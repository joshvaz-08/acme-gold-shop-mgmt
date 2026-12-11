// Go API: same HTTP contract as api/server.js (Node) and api-python/server.py. Only dependency: lib/pq.
package main

import (
	"bytes"
	"crypto/hmac"
	"crypto/sha256"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"math"
	"net/http"
	"os"
	"os/signal"
	"regexp"
	"strconv"
	"strings"
	"syscall"
	"time"

	_ "github.com/lib/pq"
)

type M = map[string]any
type apiErr struct {
	code int
	msg  string
}

var (
	db  *sql.DB
	cfg struct {
		Roles     []string            `json:"roles"`
		Acl       map[string][]string `json:"acl"`
		Readonly  []string            `json:"readonly"`
		Readers   map[string][]string `json:"readers"`
		Flow      map[string][]string `json:"flow"`
		Frozen    map[string][]string `json:"frozen"`
		Unique    map[string]string   `json:"unique"`
		Purities  []string            `json:"purities"`
		Templates map[string]string   `json:"templates"`
	}
	secret   []byte
	mergeRe  = regexp.MustCompile(`\{\{\s*([^{}]+?)\s*\}\}`)
	dayRe    = regexp.MustCompile(`^@today(?:-(\d+))?$`)
	env      = os.Getenv
	modOrder []string
)

func fail(code int, msg string) { panic(apiErr{code, msg}) }
func has(a []string, s string) bool {
	for _, x := range a {
		if x == s {
			return true
		}
	}
	return false
}

// ---------- logic (same maths as shared/logic.js; integer paise, round half up) ----------
func rnd(v float64) int64 { return int64(math.Floor(v + 0.5)) }
func num(v any) float64 {
	switch t := v.(type) {
	case nil:
		return 0
	case float64:
		return t
	case string:
		s := strings.TrimSpace(t)
		if s == "" {
			return 0
		}
		f, err := strconv.ParseFloat(s, 64)
		if err != nil {
			return math.NaN()
		}
		return f
	}
	return math.NaN()
}
func p(v any) int64 {
	n := num(v)
	if n != n {
		return 0
	}
	return rnd(n * 100)
}
func money(v int64) string {
	s := ""
	if v < 0 {
		s, v = "-", -v
	}
	return fmt.Sprintf("%s%d.%02d", s, v/100, v%100)
}
func jsnum(v any) string {
	n := num(v)
	if n == math.Trunc(n) {
		return strconv.FormatInt(int64(n), 10)
	}
	return strconv.FormatFloat(n, 'f', -1, 64)
}
func str(v any) string {
	switch t := v.(type) {
	case nil:
		return ""
	case string:
		return t
	case float64:
		return jsnum(t)
	}
	return fmt.Sprint(v)
}
func merge(t string, d M) string {
	return mergeRe.ReplaceAllStringFunc(t, func(m string) string {
		k := mergeRe.FindStringSubmatch(m)[1]
		if d[k] == nil {
			return ""
		}
		return str(d[k])
	})
}
func sms(to any, text string) M { return M{"To": to, "Message": text, "Status": "Simulated"} }
func exchange(g, pur, loss, r24 any) (string, int64) {
	gg, pp, ll := num(g), num(pur), num(loss)
	if !(gg > 0 && pp > 0 && pp <= 100 && ll >= 0 && ll < 100) {
		fail(400, "Check old gold weight, purity and melting loss")
	}
	mg := rnd(gg * 1000 * pp / 100 * (1 - ll/100))
	return fmt.Sprintf("%.3f", float64(mg)/1000), rnd(float64(mg) / 1000 * num(r24) * 100)
}
func check(m string, d M) string {
	switch m {
	case "inventory":
		if str(d["Tag"]) == "" || !(num(d["Net g"]) > 0 && num(d["Making ₹"]) >= 0 && has(cfg.Purities, str(d["Purity"]))) {
			return "Check weight, making charge and purity"
		}
		d["Net g"] = fmt.Sprintf("%.3f", num(d["Net g"]))
		d["Making ₹"] = fmt.Sprintf("%.2f", num(d["Making ₹"]))
	case "rates":
		if !has(cfg.Purities, str(d["Purity"])) || !(num(d["Rate ₹"]) > 0) {
			return "Check purity and rate"
		}
		d["Updated"] = time.Now().UTC().Format("2006-01-02 15:04")
	case "diamonds":
		if !(num(d["Carat"]) > 0) {
			return "Check carat weight"
		}
	case "purchase":
		if !(num(d["Weight g"]) > 0) {
			return "Check purchase weight"
		}
	case "templates":
		if str(d["Name"]) == "" || str(d["Body"]) == "" {
			return "Template needs a name and text"
		}
	}
	return ""
}
func bill(item M, rate any, q M, r24 any) M {
	t := p(num(item["Net g"])*num(rate) + num(item["Making ₹"]))
	var half, ig int64
	if str(q["supply"]) == "Other state" {
		ig = rnd(float64(t) * .03)
	} else {
		half = rnd(float64(t) * .015)
	}
	total := t + 2*half + ig
	old := p(q["old"])
	ex := M{}
	if num(q["oldGross"]) > 0 {
		fine, v := exchange(q["oldGross"], q["oldPurity"], q["oldLoss"], r24)
		old = v
		ex = M{"Old gold g": fmt.Sprintf("%.3f", num(q["oldGross"])), "Old purity %": jsnum(q["oldPurity"]), "Melting loss %": jsnum(q["oldLoss"]), "Fine g": fine}
	}
	if old < 0 || old > total {
		fail(400, "Old gold value must be between 0 and the bill total")
	}
	due := total - old
	type part struct {
		k string
		v int64
	}
	var parts []part
	for _, k := range []string{"Cash", "UPI", "Card", "Bank"} {
		if v := p(q[k]); v != 0 {
			if v < 0 {
				fail(400, "Payments cannot be negative")
			}
			parts = append(parts, part{k, v})
		}
	}
	if len(parts) == 0 {
		parts = append(parts, part{"Cash", due})
	}
	var ps []string
	var sum int64
	for _, a := range parts {
		sum += a.v
		ps = append(ps, a.k+" "+money(a.v))
	}
	if sum != due {
		fail(400, "Payments must add up to "+money(due))
	}
	typ := "Barcode"
	if str(item["Tag"]) == "LOOSE" {
		typ = "Manual"
	}
	out := M{"Invoice": fmt.Sprintf("INV-%d", time.Now().UnixMilli()), "Date": time.Now().UTC().Format("2006-01-02"), "Customer": q["customer"], "Item": item["Item"], "Tag": item["Tag"],
		"Type": typ, "Net g": str(item["Net g"]), "Rate ₹": jsnum(rate), "Making ₹": jsnum(item["Making ₹"]),
		"Taxable": money(t), "CGST": money(half), "SGST": money(half), "IGST": money(ig), "Total": money(total), "Old gold": money(old), "Fine g": "0.000"}
	for k, v := range ex {
		out[k] = v
	}
	out["To pay"] = money(due)
	out["Payment"] = strings.Join(ps, " + ")
	return out
}

// ---------- JWT HS256 ----------
var b64 = base64.RawURLEncoding

func mac(s string) string {
	h := hmac.New(sha256.New, secret)
	h.Write([]byte(s))
	return b64.EncodeToString(h.Sum(nil))
}
func sign(user string) string {
	h := b64.EncodeToString([]byte(`{"alg":"HS256","typ":"JWT"}`))
	pl, _ := json.Marshal(M{"user": user, "role": user, "exp": time.Now().Add(8 * time.Hour).Unix()})
	b := h + "." + b64.EncodeToString(pl)
	return b + "." + mac(b)
}
func verify(tok string) M {
	f := strings.Split(tok, ".")
	if len(f) != 3 || !hmac.Equal([]byte(f[2]), []byte(mac(f[0]+"."+f[1]))) {
		return nil
	}
	hd, e1 := b64.DecodeString(f[0])
	pl, e2 := b64.DecodeString(f[1])
	var h, d M
	if e1 != nil || e2 != nil || json.Unmarshal(hd, &h) != nil || json.Unmarshal(pl, &d) != nil || h["alg"] != "HS256" {
		return nil
	}
	if e, ok := d["exp"].(float64); !ok || int64(e) <= time.Now().Unix() {
		return nil
	}
	return d
}

// ---------- database ----------
func js(v any) string {
	var b bytes.Buffer
	e := json.NewEncoder(&b)
	e.SetEscapeHTML(false)
	e.Encode(v)
	return strings.TrimSpace(b.String())
}
func unj(s []byte) M { var m M; json.Unmarshal(s, &m); return m }
func must(err error) {
	if err != nil {
		panic(err)
	}
}
func tpl(t *sql.Tx, name string) string {
	var b string
	if t.QueryRow("select data->>'Body' from records where module='templates' and data->>'Name'=$1 order by id desc limit 1", name).Scan(&b) == nil {
		return b
	}
	return cfg.Templates[name]
}
func rate(t *sql.Tx, pur string) string {
	var r string
	if t.QueryRow("select data->>'Rate ₹' from records where module='rates' and data->>'Purity'=$1 order by id desc limit 1", pur).Scan(&r) != nil {
		return ""
	}
	return r
}
func logA(t *sql.Tx, u, a string, d any) {
	_, err := t.Exec("insert into audit(who,action,detail) values($1,$2,$3::jsonb)", u, a, js(d))
	must(err)
}
func ins(t *sql.Tx, m string, d any) {
	_, err := t.Exec("insert into records(module,data) values($1,$2::jsonb)", m, js(d))
	must(err)
}
func brand() M { return M{"Shop": env("BRAND"), "Phone": env("PHONE")} }
func day(v any) any {
	s, ok := v.(string)
	if !ok {
		return v
	}
	m := dayRe.FindStringSubmatch(s)
	if m == nil {
		return v
	}
	n, _ := strconv.Atoi(m[1])
	return time.Now().UTC().AddDate(0, 0, -n).Format("2006-01-02")
}
func tx(f func(*sql.Tx) any) any {
	t, err := db.Begin()
	must(err)
	defer func() {
		if r := recover(); r != nil {
			t.Rollback()
			panic(r)
		}
	}()
	out := f(t)
	must(t.Commit())
	return out
}
func rowsOf(t *sql.Tx, q string, a ...any) []M {
	rs, err := t.Query(q, a...)
	must(err)
	defer rs.Close()
	out := []M{}
	for rs.Next() {
		var id int
		var d []byte
		must(rs.Scan(&id, &d))
		out = append(out, M{"id": id, "data": unj(d)})
	}
	return out
}

// ---------- HTTP ----------
func can(u M, m string) {
	if !has(cfg.Acl[m], str(u["role"])) {
		fail(403, "Not allowed")
	}
}
func route(method string, a []string, b M, authz string) any {
	switch {
	case method == "GET" && len(a) == 1 && a[0] == "health":
		must(db.Ping())
		return M{"ok": true}
	case method == "GET" && len(a) == 1 && a[0] == "brand":
		return M{"name": env("BRAND"), "phone": env("PHONE"), "theme": env("THEME")}
	case method == "POST" && len(a) == 1 && a[0] == "login":
		u, pw := str(b["user"]), str(b["password"])
		if !has(cfg.Roles, u) || !hmac.Equal([]byte(pw), []byte(env("DEMO_PASSWORD"))) {
			fail(401, "Wrong user or password")
		}
		mods := []string{}
		for _, m := range modOrder {
			if has(cfg.Acl[m], u) {
				mods = append(mods, m)
			}
		}
		return M{"token": sign(u), "user": u, "modules": mods}
	}
	var u M
	if strings.HasPrefix(authz, "Bearer ") {
		u = verify(authz[7:])
	}
	if u == nil {
		fail(401, "Sign in again")
	}
	user := str(u["user"])
	switch {
	case method == "GET" && len(a) == 1 && a[0] == "rates":
		return tx(func(t *sql.Tx) any {
			out := []any{}
			for _, r := range rowsOf(t, "select id,data from records where module='rates' order by id") {
				out = append(out, r["data"])
			}
			return out
		})
	case method == "GET" && len(a) == 2 && a[0] == "m":
		m := a[1]
		if !has(cfg.Readers[m], str(u["role"])) {
			can(u, m)
		}
		return tx(func(t *sql.Tx) any {
			if m == "audit" {
				rs, err := t.Query("select id,at,who,action from audit order by id desc limit 200")
				must(err)
				defer rs.Close()
				out := []M{}
				for rs.Next() {
					var id int
					var at time.Time
					var who, act string
					must(rs.Scan(&id, &at, &who, &act))
					out = append(out, M{"id": id, "data": M{"When": at.UTC().Format("2006-01-02 15:04:05"), "User": who, "Action": act}})
				}
				return out
			}
			return rowsOf(t, "select id,data from records where module=$1 order by id desc limit 200", m)
		})
	case method == "POST" && len(a) == 2 && a[0] == "m":
		m := a[1]
		can(u, m)
		if has(cfg.Readonly, m) {
			fail(403, "Not allowed here")
		}
		if k := cfg.Unique[m]; k != "" {
			var x int
			if db.QueryRow("select 1 from records where module=$1 and data->>$2=$3", m, k, str(b[k])).Scan(&x) == nil {
				fail(400, k+" already used")
			}
		}
		if e := check(m, b); e != "" {
			fail(400, e)
		}
		return tx(func(t *sql.Tx) any {
			if m == "inventory" {
				var x int
				if t.QueryRow("select 1 from records where module='inventory' and data->>'Tag'=$1", str(b["Tag"])).Scan(&x) == nil {
					fail(400, "Tag already used")
				}
				ins(t, "barcode", M{"Tag": b["Tag"], "Item": b["Item"], "Status": "New"})
			}
			ins(t, m, b)
			logA(t, user, "add "+m, b)
			return M{"ok": true}
		})
	case (method == "PUT" || method == "DELETE") && len(a) == 3 && a[0] == "m":
		m := a[1]
		can(u, m)
		if m == "audit" || m == "sms" || (m == "sales" && method == "DELETE") {
			fail(403, "Bills, audit and sent messages are retained")
		}
		id, err := strconv.Atoi(a[2])
		must(err)
		return tx(func(t *sql.Tx) any {
			var raw []byte
			if t.QueryRow("select data from records where id=$1 and module=$2", id, m).Scan(&raw) != nil {
				fail(404, "Record not found")
			}
			old := unj(raw)
			if method == "DELETE" {
				if has(cfg.Readonly, m) || m == "sms" {
					fail(403, "Bills, audit and sent messages are retained")
				}
				if m == "rates" {
					fail(409, "Rates keep their history. Add a new rate instead")
				}
				if has(cfg.Frozen[m], str(old["Status"])) {
					fail(409, "This record is "+str(old["Status"])+" and locked")
				}
				if m == "inventory" {
					var x int
					if t.QueryRow("select 1 from records where module='diamonds' and data->>'Tag'=$1", str(old["Tag"])).Scan(&x) == nil {
						fail(409, "Delete linked diamond records first")
					}
					_, err := t.Exec("delete from records where module='barcode' and data->>'Tag'=$1", str(old["Tag"]))
					must(err)
				}
				if m == "barcode" {
					var x int
					if t.QueryRow("select 1 from records where module='inventory' and data->>'Tag'=$1", str(old["Tag"])).Scan(&x) == nil {
						fail(409, "Delete the stock item to remove its tag")
					}
				}
				_, err := t.Exec("delete from records where id=$1 and module=$2", id, m)
				must(err)
				logA(t, user, "delete "+m+" "+strconv.Itoa(id), old)
				return M{"ok": true}
			}
			if m == "sales" {
				if str(b["Status"]) != "Void" || len(b) != 1 {
					fail(403, "Bills cannot be edited, only voided")
				}
				if !has([]string{"owner", "manager"}, str(u["role"])) {
					fail(403, "Only owner or manager can void a bill")
				}
				if str(old["Status"]) == "Void" {
					fail(409, "Bill is already void")
				}
				_, err := t.Exec("update records set data=data||$1::jsonb where id=$2", js(M{"Status": "Void"}), id)
				must(err)
				if str(old["Tag"]) != "LOOSE" {
					_, err = t.Exec("update records set data=data||$1::jsonb where module='inventory' and data->>'Tag'=$2 and data->>'Status'='Sold'", js(M{"Status": "In stock"}), str(old["Tag"]))
					must(err)
				}
				logA(t, user, "void "+str(old["Invoice"]), b)
				return M{"ok": true}
			}
			if m == "sms" {
				fail(403, "Sent messages cannot be edited")
			}
			if has(cfg.Frozen[m], str(old["Status"])) {
				fail(409, "This record is "+str(old["Status"])+" and locked")
			}
			if k := cfg.Unique[m]; k != "" && b[k] != nil && str(b[k]) != str(old[k]) {
				fail(409, k+" cannot be changed")
			}
			if m == "inventory" && b["Status"] != nil && str(b["Status"]) != str(old["Status"]) {
				fail(409, "Stock status changes only by billing")
			}
			if f := cfg.Flow[m]; f != nil && b["Status"] != nil && str(b["Status"]) != str(old["Status"]) {
				i, j := -1, -1
				for n, v := range f {
					if v == str(old["Status"]) {
						i = n
					}
					if v == str(b["Status"]) {
						j = n
					}
				}
				if j < 0 {
					fail(409, "Unknown status "+str(b["Status"]))
				}
				if j < i {
					fail(409, "Status cannot go backwards")
				}
				if j > i+1 {
					fail(409, "Do not skip a workflow step")
				}
			}
			_, err := t.Exec("update records set data=data||$1::jsonb where id=$2 and module=$3", js(b), id, m)
			must(err)
			if m == "orders" && str(b["Status"]) == "Ready" {
				var d []byte
				if t.QueryRow("select data from records where id=$1 and module='orders'", id).Scan(&d) == nil {
					o := unj(d)
					for k, v := range brand() {
						o[k] = v
					}
					ins(t, "sms", sms(o["Customer"], merge(tpl(t, "SMS Ready"), o)))
				}
			}
			logA(t, user, fmt.Sprintf("edit %s %d", m, id), b)
			return M{"ok": true}
		})
	case method == "POST" && len(a) == 2 && a[0] == "exchange" && a[1] == "quote":
		can(u, "exchange")
		return tx(func(t *sql.Tx) any {
			r24 := rate(t, "24K")
			fine, paise := exchange(b["gross"], b["purity"], b["loss"], r24)
			return M{"fine": fine, "value": money(paise), "rate24": r24}
		})
	case method == "POST" && len(a) == 1 && a[0] == "bill":
		can(u, "sales")
		cust := b["customer"]
		if strings.TrimSpace(str(cust)) == "" {
			fail(400, "Customer name needed")
		}
		return tx(func(t *sql.Tx) any {
			var item M
			invID := -1
			if lo, ok := b["loose"].(M); ok {
				item = M{"Item": lo["Item"], "Tag": "LOOSE", "Purity": lo["Purity"], "Net g": lo["Net g"], "Making ₹": lo["Making ₹"]}
				if str(item["Item"]) == "" {
					item["Item"] = "Loose item"
				}
				if !(num(item["Net g"]) > 0 && num(item["Making ₹"]) >= 0 && has(cfg.Purities, str(item["Purity"]))) {
					fail(400, "Check weight, making charge and purity")
				}
			} else {
				var d []byte
				if t.QueryRow("select id,data from records where module='inventory' and data->>'Tag'=$1 and data->>'Status'='In stock' for update", str(b["tag"])).Scan(&invID, &d) != nil {
					fail(404, "Tag not in stock")
				}
				item = unj(d)
			}
			rt, r24 := rate(t, str(item["Purity"])), rate(t, "24K")
			if rt == "" || r24 == "" {
				fail(400, "Set the daily rate first")
			}
			bl := bill(item, rt, b, r24)
			bd := brand()
			for k, v := range bl {
				bd[k] = v
			}
			ins(t, "sms", sms(cust, merge(tpl(t, "SMS Bill"), bd)))
			ins(t, "sales", bl)
			if num(b["oldGross"]) > 0 {
				ins(t, "exchange", M{"Invoice": bl["Invoice"], "Customer": cust, "Gross g": bl["Old gold g"], "Purity %": bl["Old purity %"], "Loss %": bl["Melting loss %"], "Fine g": bl["Fine g"], "Status": "Received"})
			}
			if invID >= 0 {
				_, err := t.Exec(`update records set data=data||'{"Status":"Sold"}' where id=$1`, invID)
				must(err)
			}
			logA(t, user, "bill "+str(bl["Invoice"]), bl)
			return bl
		})
	case method == "GET" && len(a) == 2 && a[0] == "receipt":
		can(u, "sales")
		return tx(func(t *sql.Tx) any {
			var d []byte
			if t.QueryRow("select data from records where module='sales' and data->>'Invoice'=$1", a[1]).Scan(&d) != nil {
				fail(404, "Invoice not found")
			}
			x := unj(d)
			for k, v := range brand() {
				x[k] = v
			}
			return M{"text": merge(tpl(t, "Receipt"), x)}
		})
	}
	fail(404, "Not found")
	return nil
}
func handler(w http.ResponseWriter, r *http.Request) {
	send := func(code int, v any) {
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		w.WriteHeader(code)
		io.WriteString(w, js(v)+"\n")
	}
	defer func() {
		if x := recover(); x != nil {
			if e, ok := x.(apiErr); ok {
				send(e.code, M{"error": e.msg})
				return
			}
			fmt.Fprintln(os.Stderr, "error:", x)
			send(400, M{"error": "Could not save. Check the values."})
		}
	}()
	parts := strings.Split(strings.Trim(r.URL.Path, "/"), "/")
	if parts[0] != "api" {
		fail(404, "Not found")
	}
	b := M{}
	if r.Method == "POST" || r.Method == "PUT" {
		raw, _ := io.ReadAll(r.Body)
		if len(bytes.TrimSpace(raw)) > 0 && json.Unmarshal(raw, &b) != nil {
			fail(400, "Bad request")
		}
	}
	send(200, route(r.Method, parts[1:], b, r.Header.Get("Authorization")))
}

// orderOf returns the keys of the "acl" object in file order (Go maps are unordered).
func orderOf(d []byte) []string {
	dec := json.NewDecoder(bytes.NewReader(d))
	var out []string
	depth, inAcl := 0, false
	for {
		t, err := dec.Token()
		if err != nil {
			return out
		}
		switch v := t.(type) {
		case json.Delim:
			if v == '{' || v == '[' {
				depth++
			} else {
				depth--
				if inAcl && depth == 1 {
					return out
				}
			}
		case string:
			if depth == 1 && v == "acl" {
				inAcl = true
			} else if inAcl && depth == 2 {
				out = append(out, v)
			}
		}
	}
}

func main() {
	d, err := os.ReadFile("acl.json")
	must(err)
	must(json.Unmarshal(d, &cfg))
	modOrder = orderOf(d)
	secret = []byte(env("JWT_SECRET"))
	port, host := env("DB_PORT"), env("DB_HOST")
	if port == "" {
		port = "5433"
	}
	if host == "" {
		host = "127.0.0.1"
	}
	db, err = sql.Open("postgres", fmt.Sprintf("host=%s port=%s user=postgres password=%s dbname=postgres sslmode=disable client_encoding=UTF8 TimeZone=UTC", host, port, env("DB_PASSWORD")))
	must(err)
	db.SetMaxOpenConns(8)
	for i := 0; db.Ping() != nil; i++ {
		if i > 40 {
			fmt.Fprintln(os.Stderr, "database not reachable")
			os.Exit(1)
		}
		time.Sleep(time.Second)
	}
	schema, err := os.ReadFile("schema.sql")
	must(err)
	_, err = db.Exec(string(schema))
	must(err)
	var n int
	db.QueryRow("select count(*) from records").Scan(&n)
	if n == 0 {
		seed, err := os.ReadFile("seed.json")
		must(err)
		var rows [][]json.RawMessage
		must(json.Unmarshal(seed, &rows))
		t, _ := db.Begin()
		for _, r := range rows {
			var m string
			var data M
			json.Unmarshal(r[0], &m)
			json.Unmarshal(r[1], &data)
			if data["Date"] != nil {
				data["Date"] = day(data["Date"])
			}
			ins(t, m, data)
		}
		must(t.Commit())
	}
	c := make(chan os.Signal, 1)
	signal.Notify(c, syscall.SIGINT, syscall.SIGTERM)
	go func() { <-c; os.Exit(0) }()
	p2 := env("PORT")
	if p2 == "" {
		p2 = "4000"
	}
	http.HandleFunc("/", handler)
	must(http.ListenAndServe("127.0.0.1:"+p2, nil))
}
