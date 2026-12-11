"""Python API: same HTTP contract as api/server.js (Node) and api-go. Standard library + psycopg2 only."""
import base64, hashlib, hmac, json, math, os, re, sys, time
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
try:
    import psycopg2, psycopg2.extras
    from psycopg2.pool import ThreadedConnectionPool
except ImportError as e:
    sys.exit('Database driver missing (%s). Install it with: pip install -r api-python/requirements.txt  (needs psycopg2-binary, not psycopg 3)' % e)

E = os.environ
HERE = os.path.dirname(os.path.abspath(__file__))
CFG = json.load(open(os.path.join(HERE, 'acl.json'), encoding='utf-8'))
ACL, READONLY, ROLES, PURITIES, TPL = CFG['acl'], CFG['readonly'], CFG['roles'], CFG['purities'], CFG['templates']
FLOW, FROZEN, UNIQUE = CFG.get('flow', {}), CFG.get('frozen', {}), CFG.get('unique', {})
POOL = None
J = lambda o: psycopg2.extras.Json(o, dumps=lambda x: json.dumps(x, ensure_ascii=False))

# ---------- logic (same maths as shared/logic.js; integer paise, round half up) ----------
def rnd(v): return math.floor(v + 0.5)
def num(v):  # JS unary plus: '' -> 0, junk -> NaN
    try: return float(v if v not in (None, '') else 0)
    except (ValueError, TypeError): return float('nan')
def p(v):
    n = num(v); return 0 if n != n else rnd(n * 100)
def r(v): return '%d.%02d' % (v // 100, v % 100) if v >= 0 else '-%d.%02d' % (-v // 100, -v % 100)
def jsnum(v):  # JS String(+v)
    v = num(v); return str(int(v)) if v == int(v) else repr(v)
def merge(t, d): return re.sub(r'\{\{\s*([^{}]+?)\s*\}\}', lambda m: '' if d.get(m.group(1)) is None else str(d[m.group(1)]), str(t))
def sms(to, text): return {'To': to, 'Message': text, 'Status': 'Simulated'}
def exchange(g, pur, loss, rate24):
    g, pur, loss = num(g), num(pur), num(loss)
    if not (g > 0 and 0 < pur <= 100 and 0 <= loss < 100): raise ValueError('Check old gold weight, purity and melting loss')
    mg = rnd(g * 1000 * pur / 100 * (1 - loss / 100))
    return '%.3f' % (mg / 1000), rnd(mg / 1000 * num(rate24) * 100)
def check(m, d):
    if m == 'inventory':
        if not d.get('Tag') or not (num(d.get('Net g')) > 0 and num(d.get('Making ₹')) >= 0 and d.get('Purity') in PURITIES): return 'Check weight, making charge and purity'
        d['Net g'] = '%.3f' % num(d['Net g']); d['Making ₹'] = '%.2f' % num(d['Making ₹'])
    if m == 'rates':
        if d.get('Purity') not in PURITIES or not num(d.get('Rate ₹')) > 0: return 'Check purity and rate'
        d['Updated'] = datetime.now(timezone.utc).strftime('%Y-%m-%d %H:%M')
    if m == 'diamonds' and not num(d.get('Carat')) > 0: return 'Check carat weight'
    if m == 'purchase' and not num(d.get('Weight g')) > 0: return 'Check purchase weight'
    if m == 'templates' and not (d.get('Name') and d.get('Body')): return 'Template needs a name and text'
def bill(item, rate, q, r24):
    t = p(num(item['Net g']) * num(rate) + num(item['Making ₹']))
    inter = q.get('supply') == 'Other state'
    half = 0 if inter else rnd(t * .015); ig = rnd(t * .03) if inter else 0; total = t + 2 * half + ig
    old, ex = p(q.get('old')), {}
    if num(q.get('oldGross')) > 0:
        fine, old = exchange(q.get('oldGross'), q.get('oldPurity'), q.get('oldLoss'), r24)
        ex = {'Old gold g': '%.3f' % num(q['oldGross']), 'Old purity %': jsnum(q.get('oldPurity')), 'Melting loss %': jsnum(q.get('oldLoss')), 'Fine g': fine}
    if old < 0 or old > total: raise ValueError('Old gold value must be between 0 and the bill total')
    due = total - old
    parts = [(k, p(q.get(k))) for k in ('Cash', 'UPI', 'Card', 'Bank') if p(q.get(k))]
    if any(a[1] < 0 for a in parts): raise ValueError('Payments cannot be negative')
    if not parts: parts.append(('Cash', due))
    if sum(a[1] for a in parts) != due: raise ValueError('Payments must add up to ' + r(due))
    now = datetime.now(timezone.utc)
    out = {'Invoice': 'INV-%d' % int(time.time() * 1000), 'Date': now.strftime('%Y-%m-%d'), 'Customer': q.get('customer'), 'Item': item['Item'], 'Tag': item['Tag'],
           'Type': 'Manual' if item['Tag'] == 'LOOSE' else 'Barcode', 'Net g': str(item['Net g']), 'Rate ₹': jsnum(rate), 'Making ₹': jsnum(item['Making ₹']),
           'Taxable': r(t), 'CGST': r(half), 'SGST': r(half), 'IGST': r(ig), 'Total': r(total), 'Old gold': r(old), 'Fine g': '0.000'}
    out.update(ex); out['To pay'] = r(due); out['Payment'] = ' + '.join(a[0] + ' ' + r(a[1]) for a in parts)
    return out

# ---------- JWT HS256 ----------
b64 = lambda b: base64.urlsafe_b64encode(b).rstrip(b'=').decode()
def sign(payload):
    h = b64(json.dumps({'alg': 'HS256', 'typ': 'JWT'}).encode()); pl = b64(json.dumps(payload).encode())
    return h + '.' + pl + '.' + b64(hmac.new(E['JWT_SECRET'].encode(), (h + '.' + pl).encode(), hashlib.sha256).digest())
def verify(tok):
    try:
        h, pl, sg = tok.split('.')
        ok = hmac.compare_digest(sg, b64(hmac.new(E['JWT_SECRET'].encode(), (h + '.' + pl).encode(), hashlib.sha256).digest()))
        if not ok or json.loads(base64.urlsafe_b64decode(h + '=' * (-len(h) % 4)))['alg'] != 'HS256': return None
        d = json.loads(base64.urlsafe_b64decode(pl + '=' * (-len(pl) % 4)))
        return d if d['exp'] > time.time() else None
    except Exception: return None

# ---------- database ----------
def day(v):
    m = re.match(r'^@today(?:-(\d+))?$', v) if isinstance(v, str) else None
    return (datetime.now(timezone.utc) - timedelta(days=int(m.group(1) or 0))).strftime('%Y-%m-%d') if m else v
class Tx:
    def __init__(s): s.c = POOL.getconn(); s.cur = s.c.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
    def q(s, sql, a=()): s.cur.execute(sql, a); return s.cur
    def one(s, sql, a=()): return s.q(sql, a).fetchone()
    def all(s, sql, a=()): return s.q(sql, a).fetchall()
    def __enter__(s): return s
    def __exit__(s, t, v, tb):
        (s.c.rollback if t else s.c.commit)(); POOL.putconn(s.c)
def tpl(t, name):
    r_ = t.one("select data->>'Body' b from records where module='templates' and data->>'Name'=%s order by id desc limit 1", (name,)); return r_['b'] if r_ else TPL[name]
def rate(t, pur):
    r_ = t.one("select data->>'Rate ₹' r from records where module='rates' and data->>'Purity'=%s order by id desc limit 1", (pur,)); return r_ and r_['r']
def log(t, u, a, d): t.q('insert into audit(who,action,detail) values(%s,%s,%s)', (u, a, J(d)))
def brand(): return {'Shop': E.get('BRAND'), 'Phone': E.get('PHONE')}

class Err(Exception):
    def __init__(s, code, msg): s.code, s.msg = code, msg

class H(BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'
    def log_message(s, *a): pass
    def send(s, code, obj):
        b = json.dumps(obj, ensure_ascii=False).encode()
        s.send_response(code); s.send_header('Content-Type', 'application/json; charset=utf-8'); s.send_header('Content-Length', str(len(b))); s.end_headers(); s.wfile.write(b)
    def body(s):
        n = int(s.headers.get('Content-Length') or 0); raw = s.rfile.read(n) if n else b''
        try: d = json.loads(raw) if raw else {}
        except ValueError: raise Err(400, 'Bad request')
        return d if isinstance(d, dict) else {}
    def user(s):
        a = s.headers.get('Authorization', ''); u = verify(a[7:]) if a.startswith('Bearer ') else None
        if not u: raise Err(401, 'Sign in again')
        return u
    def can(s, u, m):
        if u['role'] not in ACL.get(m, []): raise Err(403, 'Not allowed')
    def handle_any(s, method):
        try:
            path = s.path.split('?')[0].rstrip('/'); parts = path.split('/')[1:]  # ['api', ...]
            if parts[:1] != ['api']: raise Err(404, 'Not found')
            body = s.body() if method in ('POST', 'PUT') else {}
            s.send(200, s.route(method, parts[1:], body))
        except Err as e: s.send(e.code, {'error': e.msg})
        except Exception as e:
            print('error', repr(e), file=sys.stderr, flush=True); s.send(400, {'error': 'Could not save. Check the values.'})
    do_GET = lambda s: s.handle_any('GET'); do_POST = lambda s: s.handle_any('POST'); do_PUT = lambda s: s.handle_any('PUT'); do_DELETE = lambda s: s.handle_any('DELETE')
    def route(s, method, a, b):
        if a == ['health'] and method == 'GET':
            with Tx() as t: t.q('select 1')
            return {'ok': True}
        if a == ['brand'] and method == 'GET': return {'name': E.get('BRAND'), 'phone': E.get('PHONE'), 'theme': E.get('THEME')}
        if a == ['login'] and method == 'POST':
            u, pw = b.get('user'), b.get('password')
            if u not in ROLES or not isinstance(pw, str) or not hmac.compare_digest(pw.encode(), E['DEMO_PASSWORD'].encode()): raise Err(401, 'Wrong user or password')
            return {'token': sign({'user': u, 'role': u, 'exp': int(time.time()) + 8 * 3600}), 'user': u, 'modules': [m for m in ACL if u in ACL[m]]}
        u = s.user()
        if a == ['rates'] and method == 'GET':
            with Tx() as t: return [x['data'] for x in t.all("select data from records where module='rates' order by id")]
        if len(a) == 2 and a[0] == 'm' and method == 'GET':
            m = a[1]
            if u['role'] not in CFG.get('readers', {}).get(m, []): s.can(u, m)
            with Tx() as t:
                if m == 'audit': return [{'id': x['id'], 'data': {'When': x['at'].astimezone(timezone.utc).strftime('%Y-%m-%d %H:%M:%S'), 'User': x['who'], 'Action': x['action']}} for x in t.all('select id,at,who,action from audit order by id desc limit 200')]
                return t.all('select id,data from records where module=%s order by id desc limit 200', (m,))
        if len(a) == 2 and a[0] == 'm' and method == 'POST':
            m = a[1]
            if m in READONLY: s.can(u, m); raise Err(403, 'Not allowed here')
            s.can(u, m); e = check(m, b)
            if e: raise Err(400, e)
            with Tx() as t:
                k=UNIQUE.get(m)
                if k and t.one('select 1 x from records where module=%s and data->>%s=%s',(m,k,str(b.get(k)))): raise Err(400,k+' already used')
                if m == 'inventory':
                    if t.one("select 1 x from records where module='inventory' and data->>'Tag'=%s", (b['Tag'],)): raise Err(400, 'Tag already used')
                    t.q("insert into records(module,data) values('barcode',%s)", (J({'Tag': b['Tag'], 'Item': b.get('Item'), 'Status': 'New'}),))
                t.q('insert into records(module,data) values(%s,%s)', (m, J(b))); log(t, u['user'], 'add ' + m, b)
            return {'ok': True}
        if len(a) == 3 and a[0] == 'm' and method in ('PUT', 'DELETE'):
            m, i = a[1], int(a[2]); s.can(u, m)
            if m in ('audit', 'sms') or (m == 'sales' and method == 'DELETE'): raise Err(403, 'This record cannot be deleted or edited')
            with Tx() as t:
                row=t.one('select data from records where id=%s and module=%s',(i,m)); old=row and row['data']
                if not old: raise Err(404, 'Record not found')
                if method == 'DELETE':
                    if m == 'rates': raise Err(409, 'Rates keep their history. Add a new rate instead')
                    if old.get('Status') in FROZEN.get(m,[]): raise Err(409,'This record is '+str(old.get('Status'))+' and locked')
                    if m == 'inventory':
                        if t.one("select 1 x from records where module='diamonds' and data->>'Tag'=%s",(old.get('Tag'),)): raise Err(409,'Delete linked diamond records first')
                        t.q("delete from records where module='barcode' and data->>'Tag'=%s",(old.get('Tag'),))
                    if m == 'barcode' and t.one("select 1 x from records where module='inventory' and data->>'Tag'=%s",(old.get('Tag'),)): raise Err(409,'Delete the stock item to remove its tag')
                    t.q('delete from records where id=%s and module=%s',(i,m));log(t,u['user'],'delete '+m+' '+str(i),old);return {'ok':True}
                if m == 'sales':
                    if b != {'Status':'Void'}: raise Err(403,'Bills cannot be edited, only voided')
                    if u['role'] not in ('owner','manager'): raise Err(403,'Only owner or manager can void a bill')
                    if old.get('Status') == 'Void': raise Err(409,'Bill is already void')
                    t.q('update records set data=data||%s where id=%s',(J({'Status':'Void'}),i))
                    if old.get('Tag') != 'LOOSE': t.q("update records set data=data||%s where module='inventory' and data->>'Tag'=%s and data->>'Status'='Sold'",(J({'Status':'In stock'}),old.get('Tag')))
                    log(t,u['user'],'void '+str(old.get('Invoice')),b);return {'ok':True}
                if m == 'sms': raise Err(403,'Sent messages cannot be edited')
                d={**old,**b}
                if old.get('Status') in FROZEN.get(m,[]): raise Err(409,'This record is '+str(old.get('Status'))+' and locked')
                uk=UNIQUE.get(m)
                if uk in b and str(b[uk]) != str(old.get(uk)): raise Err(409,uk+' cannot be changed')
                flow=FLOW.get(m,[])
                if 'Status' in b and b['Status'] != old.get('Status') and flow:
                    if b['Status'] not in flow: raise Err(409,'Unknown status '+str(b['Status']))
                    if flow.index(b['Status']) < flow.index(old.get('Status')): raise Err(409,'Status cannot go backwards')
                    if flow.index(b['Status']) > flow.index(old.get('Status'))+1: raise Err(409,'Do not skip a workflow step')
                if m in ('inventory','orders','delivery','warranty','karagir') and old.get('Status') in {'Sold','Delivered','Returned','Received'}: raise Err(409,'This record is locked')
                if m == 'inventory' and 'Status' in b and b['Status'] != old.get('Status'): raise Err(409,'Stock status changes only by billing')
                e=check(m,d)
                if e: raise Err(400,e)
                t.q('update records set data=%s where id=%s',(J(d),i));log(t,u['user'],'edit '+m+' '+str(i),b)
                if m == 'orders' and b.get('Status') == 'Ready' and old.get('Status') != 'Ready': t.q("insert into records(module,data) values('sms',%s)",(J(sms(d.get('Customer'),merge(tpl(t,'SMS Ready'),{**d,**brand()}))),))
            return {'ok':True}
        if a == ['exchange', 'quote'] and method == 'POST':
            s.can(u, 'exchange')
            with Tx() as t: r24 = rate(t, '24K')
            try: fine, paise = exchange(b.get('gross'), b.get('purity'), b.get('loss'), r24)
            except ValueError as x: raise Err(400, str(x))
            return {'fine': fine, 'value': r(paise), 'rate24': r24}
        if a == ['bill'] and method == 'POST':
            s.can(u, 'sales'); customer = b.get('customer')
            if not customer or not str(customer).strip(): raise Err(400, 'Customer name needed')
            with Tx() as t:
                inv = None
                if b.get('loose'):
                    lo = b['loose']; item = {'Item': lo.get('Item') or 'Loose item', 'Tag': 'LOOSE', 'Purity': lo.get('Purity'), 'Net g': lo.get('Net g'), 'Making ₹': lo.get('Making ₹')}
                    if not (num(item['Net g']) > 0 and num(item['Making ₹']) >= 0 and item['Purity'] in PURITIES): raise Err(400, 'Check weight, making charge and purity')
                else:
                    inv = t.one("select id,data from records where module='inventory' and data->>'Tag'=%s and data->>'Status'='In stock' for update", (b.get('tag'),))
                    if not inv: raise Err(404, 'Tag not in stock')
                    item = inv['data']
                rt, r24 = rate(t, item['Purity']), rate(t, '24K')
                if not rt or not r24: raise Err(400, 'Set the daily rate first')
                try: bl = bill(item, rt, b, r24)
                except ValueError as x: raise Err(400, str(x))
                add = lambda m, d: t.q('insert into records(module,data) values(%s,%s)', (m, J(d)))
                add('sms', sms(customer, merge(tpl(t, 'SMS Bill'), {**bl, **brand()}))); add('sales', bl)
                if num(b.get('oldGross')) > 0: add('exchange', {'Invoice': bl['Invoice'], 'Customer': customer, 'Gross g': bl['Old gold g'], 'Purity %': bl['Old purity %'], 'Loss %': bl['Melting loss %'], 'Fine g': bl['Fine g'], 'Status': 'Received'})
                if inv: t.q("update records set data=data||'{\"Status\":\"Sold\"}' where id=%s", (inv['id'],))
                log(t, u['user'], 'bill ' + bl['Invoice'], bl)
            return bl
        if len(a) == 2 and a[0] == 'receipt' and method == 'GET':
            s.can(u, 'sales')
            with Tx() as t:
                x = t.one("select data from records where module='sales' and data->>'Invoice'=%s", (a[1],))
                if not x: raise Err(404, 'Invoice not found')
                return {'text': merge(tpl(t, 'Receipt'), {**x['data'], **brand()})}
        raise Err(404, 'Not found')

def init():
    global POOL
    for i in range(40):
        try:
            POOL = ThreadedConnectionPool(1, 8, host=E.get('DB_HOST', '127.0.0.1'), port=int(E.get('DB_PORT', 5433)), user='postgres', password=E.get('DB_PASSWORD'), dbname='postgres', options='-c timezone=UTC -c client_encoding=UTF8'); break
        except psycopg2.OperationalError:
            time.sleep(1)
    else: raise SystemExit('database not reachable')
    with Tx() as t:
        t.q(open(os.path.join(HERE, 'schema.sql'), encoding='utf-8').read())
        if t.one('select 1 x from records limit 1'): return
        for m, d in json.load(open(os.path.join(HERE, 'seed.json'), encoding='utf-8')):
            if d.get('Date'): d['Date'] = day(d['Date'])
            t.q('insert into records(module,data) values(%s,%s)', (m, J(d)))

if __name__ == '__main__':
    init()
    srv = ThreadingHTTPServer(('127.0.0.1', int(E.get('PORT', 4000))), H); srv.daemon_threads = True
    import signal; signal.signal(signal.SIGTERM, lambda *a: os._exit(0)); signal.signal(signal.SIGINT, lambda *a: os._exit(0))
    srv.serve_forever()
