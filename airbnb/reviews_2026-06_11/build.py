"""Build the facility review dashboard (2026-06..11 check-ins) from merged.json.
Usage: python3 build.py <merged.json> <out.html>
"""
import json, sys, collections, html
sys.path.insert(0, __file__.rsplit('/', 1)[0])
from facilities import facility, ORDER, NOTES

src, out = sys.argv[1], sys.argv[2]
rows = json.load(open(src))
months = ["2026-06","2026-07","2026-08","2026-09","2026-10","2026-11"]
by = collections.defaultdict(list)
names = {}
for r in rows:
    k, disp = facility(r["listing_name"]); by[k].append(r); names[k] = disp

def stats(v):
    rs = [r["rating"] for r in v]
    return dict(n=len(rs), avg=round(sum(rs)/len(rs), 2),
                s5=sum(x == 5 for x in rs), s4=sum(x == 4 for x in rs), low=sum(x <= 3 for x in rs))

fac = []
for k in ORDER:
    v = by[k]; s = stats(v)
    tags = collections.Counter(t for r in v for t in (r.get("tags") or []))
    mon = {m: [r["rating"] for r in v if r["checkin"][:7] == m] for m in months}
    listings = sorted(set(r["listing_name"] for r in v))
    fac.append(dict(key=k, name=names[k], **s,
        tags=tags.most_common(4),
        monthly=[dict(m=m, n=len(x), avg=(round(sum(x)/len(x), 2) if x else None)) for m, x in mon.items()],
        listings=listings, **NOTES[k]))

allr = [r["rating"] for r in rows]
overall = dict(n=len(allr), avg=round(sum(allr)/len(allr), 2), s5=sum(x == 5 for x in allr),
               low=sum(x <= 3 for x in allr), facilities=len(fac))
monthly = []
for m in months:
    x = [r["rating"] for r in rows if r["checkin"][:7] == m]
    monthly.append(dict(m=m, n=len(x), avg=round(sum(x)/len(x), 2), s5=sum(v == 5 for v in x)))
alltags = collections.Counter(t for r in rows for t in (r.get("tags") or [])).most_common(8)

ISSUES = ["清掃・メンテ", "臭い", "虫", "入室・道案内・鍵", "騒音・遮光", "立地・周辺"]
data = dict(overall=overall, monthly=monthly, fac=fac, alltags=alltags, issues=ISSUES)
tpl = open(__file__.rsplit('/', 1)[0] + "/template.html").read()
open(out, "w").write(tpl.replace("/*DATA*/null", json.dumps(data, ensure_ascii=False)))
print("wrote", out, overall)
