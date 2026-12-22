import 'dotenv/config';
import express from 'express';
import cookieParser from 'cookie-parser';
import rateLimit from 'express-rate-limit';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import Database from 'better-sqlite3';
import Stripe from 'stripe';
import OpenAI from 'openai';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const app=express(), db=new Database('jhona.db');
db.pragma('journal_mode = WAL');
db.exec(`CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY,email TEXT UNIQUE NOT NULL,password TEXT NOT NULL,credits INTEGER NOT NULL DEFAULT 5,subscribed INTEGER NOT NULL DEFAULT 0,stripe_customer TEXT UNIQUE,stripe_subscription TEXT);CREATE TABLE IF NOT EXISTS messages(id INTEGER PRIMARY KEY,user_id INTEGER NOT NULL,role TEXT NOT NULL,content TEXT NOT NULL,created_at TEXT DEFAULT CURRENT_TIMESTAMP);`);
const secret=process.env.JWT_SECRET;
if(!secret || secret.length<24) console.warn('WARNING: set a strong JWT_SECRET in .env');
const stripe=process.env.STRIPE_SECRET_KEY?new Stripe(process.env.STRIPE_SECRET_KEY):null;
const ai=process.env.OPENAI_API_KEY?new OpenAI({apiKey:process.env.OPENAI_API_KEY}):null;
const base=process.env.BASE_URL||'http://localhost:3000';
const dir=path.dirname(fileURLToPath(import.meta.url));
function session(req,res,next){try{req.user=jwt.verify(req.cookies.jhona_session,secret);next()}catch{res.status(401).json({error:'Please sign in.'})}}
function publicUser(id){const u=db.prepare('SELECT id,email,credits,subscribed FROM users WHERE id=?').get(id);return u||null}
function setSession(res,id){res.cookie('jhona_session',jwt.sign({id},secret,{expiresIn:'14d'}),{httpOnly:true,sameSite:'lax',secure:base.startsWith('https:'),maxAge:1209600000})}
function fail(res,e){console.error(e);res.status(500).json({error:'Something went wrong. Please try again.'})}
// Stripe requires the raw body to verify event signatures.
app.post('/api/webhook',express.raw({type:'application/json'}),(req,res)=>{
 if(!stripe||!process.env.STRIPE_WEBHOOK_SECRET)return res.sendStatus(503);
 let event;try{event=stripe.webhooks.constructEvent(req.body,req.headers['stripe-signature'],process.env.STRIPE_WEBHOOK_SECRET)}catch{return res.sendStatus(400)}
 try{
 const s=event.data.object;
 if(event.type==='checkout.session.completed'&&s.mode==='subscription'&&s.subscription){db.prepare('UPDATE users SET stripe_customer=?,stripe_subscription=? WHERE id=?').run(s.customer,s.subscription,Number(s.client_reference_id));}
 if(['customer.subscription.created','customer.subscription.updated','customer.subscription.deleted'].includes(event.type)){
  const active=['active','trialing'].includes(s.status)?1:0;
  db.prepare('UPDATE users SET subscribed=?,stripe_subscription=? WHERE stripe_customer=?').run(active,s.id,s.customer);
 }
 if(event.type==='invoice.payment_failed')db.prepare('UPDATE users SET subscribed=0 WHERE stripe_customer=?').run(s.customer);
 res.json({received:true});
 }catch(e){fail(res,e)}
});
app.use(express.json({limit:'32kb'}),cookieParser());
app.use('/api',rateLimit({windowMs:60*1000,limit:60,standardHeaders:'draft-7',legacyHeaders:false}));
app.use(express.static(path.join(dir,'public')));
app.post('/api/register',(req,res)=>{const email=String(req.body.email||'').trim().toLowerCase(),password=String(req.body.password||'');if(!/^\S+@\S+\.\S+$/.test(email)||password.length<8)return res.status(400).json({error:'Use a valid email and password of at least 8 characters.'});try{const result=db.prepare('INSERT INTO users(email,password) VALUES(?,?)').run(email,bcrypt.hashSync(password,12));setSession(res,result.lastInsertRowid);res.json(publicUser(result.lastInsertRowid))}catch(e){res.status(409).json({error:'This email is already registered.'})}});
app.post('/api/login',(req,res)=>{const u=db.prepare('SELECT * FROM users WHERE email=?').get(String(req.body.email||'').trim().toLowerCase());if(!u||!bcrypt.compareSync(String(req.body.password||''),u.password))return res.status(401).json({error:'Incorrect email or password.'});setSession(res,u.id);res.json(publicUser(u.id))});
app.post('/api/logout',(req,res)=>{res.clearCookie('jhona_session');res.json({ok:true})});
app.get('/api/me',session,(req,res)=>res.json(publicUser(req.user.id)));
app.get('/api/history',session,(req,res)=>res.json(db.prepare('SELECT role,content FROM messages WHERE user_id=? ORDER BY id DESC LIMIT 40').all(req.user.id).reverse()));
app.post('/api/chat',session,async(req,res)=>{
 const text=String(req.body.message||'').trim();if(!text||text.length>2000)return res.status(400).json({error:'Please enter a message under 2,000 characters.'});
 const u=publicUser(req.user.id);if(!u)return res.sendStatus(401);
 if(!u.subscribed&&u.credits<=0)return res.status(402).json({error:'Your 5 free credits are finished. Subscribe for £2/month to continue.',paywall:true});
 if(!ai)return res.status(503).json({error:'AI is not configured yet. The site owner needs to add an OpenAI API key.'});
 // Reserve a credit atomically before calling the model to prevent parallel free-use bypass.
 if(!u.subscribed){const r=db.prepare('UPDATE users SET credits=credits-1 WHERE id=? AND credits>0 AND subscribed=0').run(u.id);if(!r.changes)return res.status(402).json({error:'Free credits finished.',paywall:true})}
 try{
  const history=db.prepare('SELECT role,content FROM messages WHERE user_id=? ORDER BY id DESC LIMIT 12').all(u.id).reverse();
  const response=await ai.responses.create({model:process.env.OPENAI_MODEL||'gpt-4.1-mini',instructions:'You are Jhona AI, a warm, helpful assistant. Be clear, accurate and honest.',input:[...history.map(m=>({role:m.role,content:m.content})),{role:'user',content:text}],max_output_tokens:600});
  const answer=response.output_text||'Sorry, I could not generate a reply.';
  db.prepare('INSERT INTO messages(user_id,role,content) VALUES(?,?,?)').run(u.id,'user',text);
  db.prepare('INSERT INTO messages(user_id,role,content) VALUES(?,?,?)').run(u.id,'assistant',answer);
  res.json({answer,user:publicUser(u.id)});
 }catch(e){if(!u.subscribed)db.prepare('UPDATE users SET credits=credits+1 WHERE id=?').run(u.id);fail(res,e)}
});
app.post('/api/checkout',session,async(req,res)=>{if(!stripe||!process.env.STRIPE_PRICE_ID)return res.status(503).json({error:'Payments are not configured yet. Add Stripe keys and a £2 monthly price.'});try{
 const u=db.prepare('SELECT * FROM users WHERE id=?').get(req.user.id);if(u.subscribed)return res.status(400).json({error:'You already have a subscription.'});
 let customer=u.stripe_customer;if(!customer){const c=await stripe.customers.create({email:u.email});customer=c.id;db.prepare('UPDATE users SET stripe_customer=? WHERE id=?').run(customer,u.id)}
 const checkout=await stripe.checkout.sessions.create({mode:'subscription',customer,line_items:[{price:process.env.STRIPE_PRICE_ID,quantity:1}],client_reference_id:String(u.id),success_url:base+'/?checkout=success',cancel_url:base+'/?checkout=cancel'});
 res.json({url:checkout.url});}catch(e){fail(res,e)}});
app.post('/api/portal',session,async(req,res)=>{if(!stripe)return res.status(503).json({error:'Payments not configured.'});try{const u=db.prepare('SELECT stripe_customer FROM users WHERE id=?').get(req.user.id);if(!u?.stripe_customer)return res.status(400).json({error:'No billing account found.'});const portal=await stripe.billingPortal.sessions.create({customer:u.stripe_customer,return_url:base});res.json({url:portal.url})}catch(e){fail(res,e)}});
app.listen(Number(process.env.PORT)||3000,()=>console.log('Jhona AI ready at '+base));
