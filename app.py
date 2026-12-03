import csv, hashlib, hmac, http.cookies, json, os, secrets, sqlite3, sys, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse

ROOT=Path(__file__).resolve().parent
DB=ROOT/'operator.sqlite3'
def db():
 c=sqlite3.connect(DB, timeout=15); c.row_factory=sqlite3.Row; c.execute('PRAGMA foreign_keys=ON'); return c
def init():
 with db() as c:
  c.executescript('''CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, username TEXT UNIQUE NOT NULL, salt BLOB NOT NULL, password BLOB NOT NULL, role TEXT NOT NULL); CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY,user_id INTEGER NOT NULL,expires INTEGER NOT NULL,csrf TEXT NOT NULL); CREATE TABLE IF NOT EXISTS leads(id INTEGER PRIMARY KEY, name TEXT NOT NULL,phone TEXT NOT NULL,address TEXT,website TEXT,maps TEXT,details TEXT,source_id TEXT, status TEXT NOT NULL DEFAULT 'ready',available_at INTEGER NOT NULL DEFAULT 0, reserved_by INTEGER,reserved_until INTEGER, UNIQUE(phone,name)); CREATE TABLE IF NOT EXISTS calls(id INTEGER PRIMARY KEY,lead_id INTEGER NOT NULL,user_id INTEGER NOT NULL,result TEXT NOT NULL,note TEXT NOT NULL,created_at INTEGER NOT NULL,FOREIGN KEY(lead_id) REFERENCES leads(id));''')
def password_hash(password,salt): return hashlib.scrypt(password.encode(),salt=salt,n=16384,r=8,p=1)
def create_user(username,password,role):
 if len(password)<12: raise ValueError('Пароль должен содержать не менее 12 символов')
 salt=secrets.token_bytes(16)
 with db() as c: c.execute('INSERT INTO users(username,salt,password,role) VALUES(?,?,?,?)',(username,salt,password_hash(password,salt),role))
def imp(path):
 count=0
 with open(path,encoding='utf-8-sig',newline='') as f, db() as c:
  for r in csv.DictReader(f):
   name=(r.get('Компания') or '').strip(); phone=(r.get('Телефон') or '').strip(); digits=''.join(filter(str.isdigit,phone))
   if not name or len(digits)<10: continue
   details='\n'.join(filter(None,[r.get('Итог проверки сайта',''),r.get('Что мешает',''),r.get('Уточнить при звонке','')]))
   result=c.execute('INSERT OR IGNORE INTO leads(name,phone,address,website,maps,details,source_id) VALUES(?,?,?,?,?,?,?)',(name,digits,r.get('Адрес',''),r.get('Сайт в источнике',''),r.get('Google Maps',''),details,r.get('ID компании',''))); count+=result.rowcount
 return count
class Handler(BaseHTTPRequestHandler):
 def send_json(self,status,data):
  b=json.dumps(data,ensure_ascii=False).encode(); self.send_response(status); self.send_header('Content-Type','application/json; charset=utf-8'); self.send_header('Cache-Control','no-store'); self.send_header('X-Content-Type-Options','nosniff'); self.end_headers(); self.wfile.write(b)
 def session(self,c):
  jar=http.cookies.SimpleCookie(); jar.load(self.headers.get('Cookie','')); token=jar.get('session');
  if not token:return None
  return c.execute('SELECT users.id,users.username,users.role,sessions.csrf FROM sessions JOIN users ON users.id=sessions.user_id WHERE sessions.token=? AND sessions.expires>?',(token.value,int(time.time()))).fetchone()
 def do_GET(self):
  path=urlparse(self.path).path
  if path=='/':
   b=(ROOT/'index.html').read_bytes(); self.send_response(200); self.send_header('Content-Type','text/html; charset=utf-8'); self.send_header('Cache-Control','no-store'); self.send_header('Content-Security-Policy',"default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'"); self.end_headers(); self.wfile.write(b); return
  with db() as c:
   u=self.session(c)
   if not u:return self.send_json(401,{'error':'Требуется вход'})
   if path=='/api/me':return self.send_json(200,dict(u))
   if path=='/api/stats':
    now=int(time.time()); counts=dict(c.execute("SELECT result,COUNT(*) n FROM calls GROUP BY result").fetchall()); ready=c.execute("SELECT COUNT(*) FROM leads WHERE status IN ('ready','retry') AND available_at<=? AND (reserved_until IS NULL OR reserved_until<?)",(now,now)).fetchone()[0]; waiting=c.execute("SELECT COUNT(*) FROM leads WHERE status='retry' AND available_at>?",(now,)).fetchone()[0]; return self.send_json(200,{'counts':counts,'ready':ready,'waiting':waiting})
  self.send_json(404,{'error':'Не найдено'})
 def do_POST(self):
  path=urlparse(self.path).path
  try:
   size=int(self.headers.get('Content-Length','0'))
   if size>10000: return self.send_json(413,{'error':'Слишком большой запрос'})
   data=json.loads(self.rfile.read(size) or b'{}'); now=int(time.time())
   with db() as c:
    if path=='/api/login':
     row=c.execute('SELECT * FROM users WHERE username=?',(str(data.get('username','')).strip(),)).fetchone(); supplied=str(data.get('password',''))
     if not row or not hmac.compare_digest(password_hash(supplied,row['salt']),row['password']): time.sleep(.5); return self.send_json(401,{'error':'Неверный логин или пароль'})
     token=secrets.token_urlsafe(32); csrf=secrets.token_urlsafe(24); c.execute('INSERT INTO sessions VALUES(?,?,?,?)',(token,row['id'],now+28800,csrf)); c.commit(); self.send_response(200); self.send_header('Set-Cookie',f'session={token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800'); self.send_header('Content-Type','application/json'); self.end_headers(); self.wfile.write(b'{"ok":true}'); return
    u=self.session(c)
    if not u:return self.send_json(401,{'error':'Требуется вход'})
    if not hmac.compare_digest(self.headers.get('X-CSRF',''),u['csrf']):return self.send_json(403,{'error':'Ошибка проверки запроса'})
    if path=='/api/logout':
     jar=http.cookies.SimpleCookie(); jar.load(self.headers.get('Cookie','')); c.execute('DELETE FROM sessions WHERE token=?',(jar['session'].value,)); return self.send_json(200,{'ok':True})
    if path=='/api/next':
     c.execute('BEGIN IMMEDIATE'); lead=c.execute("SELECT * FROM leads WHERE reserved_by=? AND reserved_until>? AND status IN ('ready','retry') ORDER BY id LIMIT 1",(u['id'],now)).fetchone()
     if not lead:
      lead=c.execute("SELECT * FROM leads WHERE status IN ('ready','retry') AND available_at<=? AND (reserved_until IS NULL OR reserved_until<=?) ORDER BY available_at,id LIMIT 1",(now,now)).fetchone()
      if lead:c.execute('UPDATE leads SET reserved_by=?,reserved_until=? WHERE id=?',(u['id'],now+1800,lead['id']))
     c.commit(); return self.send_json(200,{'lead':dict(lead) if lead else None})
    if path=='/api/result':
     result=data.get('result'); note=str(data.get('note','')).strip()[:2000]; lead_id=data.get('lead_id')
     if result not in ('connected','no_answer','declined','do_not_call','invalid'): return self.send_json(400,{'error':'Выберите результат'})
     c.execute('BEGIN IMMEDIATE'); lead=c.execute('SELECT id FROM leads WHERE id=? AND reserved_by=? AND reserved_until>?',(lead_id,u['id'],now)).fetchone()
     if not lead: c.rollback(); return self.send_json(409,{'error':'Время работы с карточкой истекло. Получите компанию снова.'})
     status='retry' if result=='no_answer' else result; available=now+1800 if result=='no_answer' else 0
     c.execute('INSERT INTO calls(lead_id,user_id,result,note,created_at) VALUES(?,?,?,?,?)',(lead_id,u['id'],result,note,now)); c.execute('UPDATE leads SET status=?,available_at=?,reserved_by=NULL,reserved_until=NULL WHERE id=?',(status,available,lead_id)); c.commit(); return self.send_json(200,{'ok':True})
    return self.send_json(404,{'error':'Не найдено'})
  except (ValueError,TypeError,json.JSONDecodeError): return self.send_json(400,{'error':'Некорректный запрос'})
 def log_message(self,fmt,*args): pass
if __name__=='__main__':
 init()
 if len(sys.argv)>1 and sys.argv[1]=='create-user':
  import getpass
  p=getpass.getpass('Пароль (12+ символов): '); confirm=getpass.getpass('Повторите пароль: ')
  if p!=confirm: sys.exit('Пароли не совпадают')
  create_user(sys.argv[2],p,'operator'); print('Пользователь создан')
 elif len(sys.argv)>1 and sys.argv[1]=='import': print('Добавлено компаний:',imp(sys.argv[2]))
 else:
  print('Кабинет: http://127.0.0.1:8787'); ThreadingHTTPServer(('127.0.0.1',8787),Handler).serve_forever()
