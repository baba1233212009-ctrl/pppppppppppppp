
require('dotenv').config();
const express=require('express');
const http=require('http');
const {Server}=require('socket.io');
const sqlite3=require('sqlite3').verbose();
const bcrypt=require('bcryptjs');
const jwt=require('jsonwebtoken');
const path=require('path');
const fs=require('fs');
const cors=require('cors');
const app=express();
const server=http.createServer(app);
const io=new Server(server,{cors:{origin:'*'}});
const PORT=process.env.PORT||3000;
const JWT_SECRET=process.env.JWT_SECRET||'dev_secret';
const DB_FILE=process.env.DATABASE_FILE||'./data/chat.db';
if(!fs.existsSync(path.dirname(DB_FILE))) fs.mkdirSync(path.dirname(DB_FILE),{recursive:true});
const db=new sqlite3.Database(DB_FILE);
db.serialize(()=>{
db.run(`CREATE TABLE IF NOT EXISTS users (id INTEGER PRIMARY KEY AUTOINCREMENT,username TEXT UNIQUE,password TEXT,created_at INTEGER DEFAULT (strftime('%s','now'))) `);
db.run(`CREATE TABLE IF NOT EXISTS messages (id INTEGER PRIMARY KEY AUTOINCREMENT,from_user INTEGER,to_user INTEGER,content TEXT,created_at INTEGER DEFAULT (strftime('%s','now')),FOREIGN KEY(from_user) REFERENCES users(id),FOREIGN KEY(to_user) REFERENCES users(id))`);
db.run(`CREATE TABLE IF NOT EXISTS contacts (id INTEGER PRIMARY KEY AUTOINCREMENT,user_id INTEGER,contact_id INTEGER,FOREIGN KEY(user_id) REFERENCES users(id),FOREIGN KEY(contact_id) REFERENCES users(id))`);
});
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname,'public')));
function generateToken(user){return jwt.sign({id:user.id,username:user.username},JWT_SECRET,{expiresIn:'7d'});}
function authenticateToken(req,res,next){const auth=req.headers['authorization'];if(!auth) return res.status(401).json({error:'Missing token'});const token=auth.split(' ')[1];jwt.verify(token,JWT_SECRET,(err,user)=>{if(err) return res.status(403).json({error:'Invalid token'});req.user=user;next();});}
// Registration & Login
app.post('/api/register',(req,res)=>{const {username,password}=req.body;if(!username||!password) return res.status(400).json({error:'Username and password required'});const hashed=bcrypt.hashSync(password,10);db.run('INSERT INTO users (username,password) VALUES (?,?)',[username,hashed],function(err){if(err) return res.status(400).json({error:'Username exists'});const user={id:this.lastID,username};const token=generateToken(user);res.json({user,token});});});
app.post('/api/login',(req,res)=>{const {username,password}=req.body;if(!username||!password) return res.status(400).json({error:'Username and password required'});db.get('SELECT id,username,password FROM users WHERE username=?',[username],(err,row)=>{if(err||!row) return res.status(400).json({error:'Invalid credentials'});if(!bcrypt.compareSync(password,row.password)) return res.status(400).json({error:'Invalid credentials'});const user={id:row.id,username:row.username};const token=generateToken(user);res.json({user,token});});});
// Contacts
app.get('/api/contacts',authenticateToken,(req,res)=>{db.all('SELECT u.id,u.username FROM contacts c JOIN users u ON u.id=c.contact_id WHERE c.user_id=?',[req.user.id],(err,rows)=>{if(err) return res.status(500).json({error:'DB error'});res.json({contacts:rows});});});
app.post('/api/contacts',authenticateToken,(req,res)=>{const {username}=req.body;if(!username) return res.status(400).json({error:'Username required'});db.get('SELECT id FROM users WHERE username=?',[username],(err,row)=>{if(err||!row) return res.status(400).json({error:'User not found'});const contact_id=row.id;db.run('INSERT INTO contacts (user_id,contact_id) VALUES (?,?)',[req.user.id,contact_id],function(err){if(err) return res.status(400).json({error:'Contact exists/DB error'});res.json({success:true,id:this.lastID,contact_id,username});});});});
// Messages
app.get('/api/messages/:otherId',authenticateToken,(req,res)=>{const otherId=parseInt(req.params.otherId);const userId=req.user.id;db.all('SELECT * FROM messages WHERE (from_user=? AND to_user=?) OR (from_user=? AND to_user=?) ORDER BY created_at ASC',[userId,otherId,otherId,userId],(err,rows)=>{if(err) return res.status(500).json({error:'DB error'});res.json({messages:rows});});});
// Socket.IO auth
io.use((socket,next)=>{const token=socket.handshake.auth && socket.handshake.auth.token;if(!token) return next(new Error('Authentication error'));jwt.verify(token,JWT_SECRET,(err,decoded)=>{if(err) return next(new Error('Authentication error'));socket.user=decoded;next();});});
const onlineSockets=new Map();
io.on('connection',socket=>{const user=socket.user;if(!onlineSockets.has(user.id)) onlineSockets.set(user.id,new Set());onlineSockets.get(user.id).add(socket.id);socket.emit('connected',{user});socket.on('private_message',payload=>{const from=user.id;const to=payload.to;const content=payload.content;db.run('INSERT INTO messages (from_user,to_user,content) VALUES (?,?,?)',[from,to,content],function(err){if(err) return socket.emit('error_message',{error:'Could not save message'});const msg={id:this.lastID,from_user:from,to_user:to,content,created_at:Math.floor(Date.now()/1000)};socket.emit('private_message',msg);const sockets=onlineSockets.get(to);if(sockets){for(const sid of sockets) io.to(sid).emit('private_message',msg);}});});socket.on('disconnect',()=>{const set=onlineSockets.get(user.id);if(set){set.delete(socket.id);if(set.size===0) onlineSockets.delete(user.id);}});});
app.get('*',(req,res)=>res.sendFile(path.join(__dirname,'public','index.html')));
server.listen(PORT,()=>console.log('Server running on port',PORT));
