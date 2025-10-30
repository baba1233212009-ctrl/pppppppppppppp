
// Client-side logic: authentication, Socket.IO, contacts, messages, session persistence
const $ = (id) => document.getElementById(id);

let socket = null;
let token = localStorage.getItem('chat_token') || null;
let me = localStorage.getItem('chat_user') ? JSON.parse(localStorage.getItem('chat_user')) : null;
let currentChatUserId = null;

// Init UI elements
const authDiv = $('auth');
const chatDiv = $('chat');
const loginForm = $('login-form');
const registerForm = $('register-form');
const showLoginBtn = $('show-login');
const showRegisterBtn = $('show-register');
const loginError = $('login-error');
const regError = $('reg-error');
const meName = $('me-name');
const contactsList = $('contacts-list');
const addContactInput = $('add-contact-username');
const addContactBtn = $('add-contact-btn');
const addContactError = $('add-contact-error');
const chatWith = $('chat-with');
const messagesDiv = $('messages');
const messageForm = $('message-form');
const messageInput = $('message-input');
const logoutBtn = $('logout');
const showContactsBtn = $('show-contacts');

const API_BASE = ''; // relative

// Helpers
function saveAuth(u, t){
  me = u;
  token = t;
  localStorage.setItem('chat_token', token);
  localStorage.setItem('chat_user', JSON.stringify(me));
  meName.textContent = me.username;
}

function clearAuth(){
  me = null;
  token = null;
  currentChatUserId = null;
  localStorage.removeItem('chat_token');
  localStorage.removeItem('chat_user');
  if(socket){ socket.disconnect(); socket = null; }
}

function showAuth(){
  authDiv.classList.remove('hidden');
  chatDiv.classList.add('hidden');
}

function showChat(){
  authDiv.classList.add('hidden');
  chatDiv.classList.remove('hidden');
  meName.textContent = me.username;
}

function apiFetch(path, opts={}){
  opts.headers = opts.headers || {};
  if(token) opts.headers['Authorization'] = 'Bearer ' + token;
  return fetch(path, opts).then(async res => {
    if(res.status === 401 || res.status === 403){
      // token expired or invalid
      logout(true);
      throw new Error('Unauthorized');
    }
    const data = await res.json().catch(()=> ({}));
    if(!res.ok) throw new Error(data.error || 'API error');
    return data;
  });
}

// Auth forms
showLoginBtn.onclick = ()=>{ showLoginBtn.classList.add('active'); showRegisterBtn.classList.remove('active'); loginForm.classList.remove('hidden'); registerForm.classList.add('hidden'); };
showRegisterBtn.onclick = ()=>{ showRegisterBtn.classList.add('active'); showLoginBtn.classList.remove('active'); registerForm.classList.remove('hidden'); loginForm.classList.add('hidden'); };

loginForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  loginError.textContent = '';
  const username = $('login-username').value.trim();
  const password = $('login-password').value.trim();
  if(!username || !password){ loginError.textContent = 'Введите имя и пароль'; return; }
  try{
    const res = await fetch('/api/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username,password})});
    const data = await res.json();
    if(!res.ok) throw new Error(data.error||'Ошибка входа');
    saveAuth(data.user, data.token);
    startApp();
  }catch(err){
    loginError.textContent = err.message;
  }
});

registerForm.addEventListener('submit', async (e)=>{
  e.preventDefault();
  regError.textContent = '';
  const username = $('reg-username').value.trim();
  const password = $('reg-password').value.trim();
  if(!username || !password){ regError.textContent = 'Введите имя и пароль'; return; }
  try{
    const res = await fetch('/api/register',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username,password})});
    const data = await res.json();
    if(!res.ok) throw new Error(data.error||'Ошибка регистрации');
    saveAuth(data.user, data.token);
    startApp();
  }catch(err){
    regError.textContent = err.message;
  }
});

// Contacts
async function loadContacts(){
  try{
    const data = await apiFetch('/api/contacts');
    contactsList.innerHTML = '';
    if(data.contacts.length === 0){
      contactsList.innerHTML = '<li style="color:#aaa;padding:6px">Нет контактов. Добавь первого.</li>';
      return;
    }
    data.contacts.forEach(c => {
      const li = document.createElement('li');
      li.className = 'contact-item';
      li.textContent = c.username;
      li.dataset.id = c.id;
      li.onclick = () => selectContact(c.id, c.username, li);
      contactsList.appendChild(li);
    });
  }catch(err){
    console.error('loadContacts', err);
  }
}

addContactBtn.addEventListener('click', async ()=>{
  addContactError.textContent = '';
  const username = addContactInput.value.trim();
  if(!username){ addContactError.textContent = 'Введите имя пользователя'; return; }
  try{
    const data = await apiFetch('/api/contacts', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ username }) });
    addContactInput.value = '';
    await loadContacts();
  }catch(err){
    addContactError.textContent = err.message;
  }
});

// Messages
async function loadMessages(otherId){
  if(!otherId) return;
  try{
    const data = await apiFetch('/api/messages/' + otherId);
    messagesDiv.innerHTML = '';
    data.messages.forEach(m => appendMessage(m));
    scrollToBottom();
  }catch(err){
    console.error('loadMessages', err);
  }
}

function appendMessage(m){
  const div = document.createElement('div');
  div.className = 'msg ' + (m.from_user === me.id ? 'me' : 'other');
  const time = new Date((m.created_at || Math.floor(Date.now()/1000))*1000).toLocaleString();
  const userLabel = m.from_user === me.id ? 'Вы' : '';
  div.innerHTML = '<div class="meta">'+ (userLabel ? userLabel + ' • ' : '') + time + '</div><div class="content">'+escapeHtml(m.content || m.text || '')+'</div>';
  messagesDiv.appendChild(div);
}

function escapeHtml(text){ return (''+text).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }

function scrollToBottom(){ messagesDiv.scrollTop = messagesDiv.scrollHeight; }

messageForm.addEventListener('submit', (e)=>{
  e.preventDefault();
  const txt = messageInput.value.trim();
  if(!txt || !currentChatUserId) return;
  if(socket && socket.connected){
    socket.emit('private_message', { to: currentChatUserId, content: txt });
    messageInput.value = '';
  } else {
    // optimistic local append
    const m = { from_user: me.id, to_user: currentChatUserId, content: txt, created_at: Math.floor(Date.now()/1000) };
    appendMessage(m);
    messageInput.value = '';
    scrollToBottom();
  }
});

// Selecting contact
function selectContact(id, username, li){
  currentChatUserId = id;
  document.querySelectorAll('.contact-item').forEach(n => n.classList.remove('active'));
  li.classList.add('active');
  chatWith.textContent = 'Чат с: ' + username;
  loadMessages(id);
}

// Socket
function connectSocket(){
  if(!token) return;
  socket = io({ auth: { token } });
  socket.on('connect_error', (err) => { console.error('Socket error', err.message); });
  socket.on('connected', (payload) => { console.log('socket connected', payload); });
  socket.on('private_message', (msg) => {
    // if message is in current chat, append; otherwise could indicate unread
    if((msg.from_user === currentChatUserId) || (msg.to_user === currentChatUserId) || (msg.from_user === me.id)){
      appendMessage(msg);
      scrollToBottom();
    } else {
      // optionally show a tiny notification - for simplicity, reload contacts
      loadContacts();
    }
  });
}

// Logout
function logout(silent){
  clearAuth();
  showAuth();
  if(!silent) {
    // reset UI fields
    contactsList.innerHTML = '';
    messagesDiv.innerHTML = '';
    chatWith.textContent = '';
  }
}

// Start app when logged in
async function startApp(){
  showChat();
  try{
    await loadContacts();
    connectSocket();
  }catch(err){
    console.error('startApp', err);
  }
}

// On load - auto-login if token exists
window.addEventListener('load', async ()=>{
  if(token && me){
    // try to load contacts to verify token;
    try{
      await loadContacts();
      showChat();
      connectSocket();
      return;
    }catch(err){
      // token invalid -> clear
      clearAuth();
    }
  }
  showAuth();
});

logoutBtn.addEventListener('click', ()=>{ logout(); });

showContactsBtn.addEventListener('click', ()=>{
  // on small screens just toggle visibility of sidebar by scrolling to it
  const sidebar = document.querySelector('.sidebar');
  if(sidebar) sidebar.scrollIntoView({behavior:'smooth'});
});
