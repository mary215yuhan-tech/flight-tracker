"""盯票：每天查一次機票價格，存進 data/prices.json，降價就寄 Email。

資料來源：
  1. fast-flights（免費，抓 Google Flights）
  2. SerpApi（備援，需要環境變數 SERPAPI_KEY；每次最多用 SERPAPI_MAX_PER_RUN 次）

環境變數（放在 GitHub Secrets）：
  GMAIL_USER, GMAIL_APP_PASSWORD, NOTIFY_TO（可省略，預設寄給 GMAIL_USER）, SERPAPI_KEY（可省略）
"""

from __future__ import annotations

import json
import os
import random
import smtplib
import sys
import time
from datetime import date, datetime, timedelta, timezone
from email.mime.text import MIMEText
from pathlib import Path
from urllib.parse import quote

ROOT = Path(__file__).resolve().parent.parent
ROUTES_FILE = ROOT / "routes.json"
DATA_FILE = ROOT / "data" / "prices.json"

TW = timezone(timedelta(hours=8))
BATCHES = int(os.environ.get("BATCHES", "3"))          # 每天只查 1/BATCHES 的日期，輪流更新
SLEEP_MIN, SLEEP_MAX = 2.5, 5.0                         # 每次查詢間隔（秒），避免被擋
SERPAPI_MAX_PER_RUN = int(os.environ.get("SERPAPI_MAX_PER_RUN", "6"))
FAST_FAIL_LIMIT = 5                                     # fast-flights 連續失敗幾次就停用
HISTORY_DAYS = 180
LOW_WINDOW_DAYS = 30

SITE_URL = os.environ.get("SITE_URL", "")


# ---------- 小工具 ----------

def today_tw() -> date:
    return datetime.now(TW).date()


def daterange(start: str, end: str):
    d = date.fromisoformat(start)
    last = date.fromisoformat(end)
    while d <= last:
        yield d
        d += timedelta(days=1)


def gf_link(frm: str, to: str, dep: str, ret: str | None) -> str:
    """Google Flights 搜尋連結（用自然語言 q，不需要網路）。"""
    q = f"Flights from {frm} to {to} on {dep}"
    if ret:
        q += f" through {ret}"
    else:
        q += " one way"
    return f"https://www.google.com/travel/flights?q={quote(q)}&curr=TWD&hl=zh-TW"


def fmt(n: int | None) -> str:
    return "—" if n is None else f"NT${n:,}"


# ---------- 查價 ----------

class Fetcher:
    def __init__(self) -> None:
        self.fast_ok = True
        self.fast_fail_streak = 0
        self.serp_key = os.environ.get("SERPAPI_KEY", "").strip()
        self.serp_used = 0
        self.stats = {"fast": 0, "serp": 0, "fail": 0}

    def search(self, route: dict, to: str, dep: str, ret: str | None) -> list[dict] | None:
        """回傳 [{price, airlines, stops}]，失敗回 None。"""
        if self.fast_ok:
            try:
                res = self._fast(route, to, dep, ret)
                self.fast_fail_streak = 0
                self.stats["fast"] += 1
                time.sleep(random.uniform(SLEEP_MIN, SLEEP_MAX))
                if res:
                    return res
            except Exception as e:  # noqa: BLE001
                self.fast_fail_streak += 1
                print(f"  fast-flights 失敗 ({to} {dep}/{ret}): {e}", file=sys.stderr)
                if self.fast_fail_streak >= FAST_FAIL_LIMIT:
                    print("  fast-flights 連續失敗，這次改用 SerpApi", file=sys.stderr)
                    self.fast_ok = False
                time.sleep(random.uniform(SLEEP_MIN, SLEEP_MAX))

        if self.serp_key and self.serp_used < SERPAPI_MAX_PER_RUN:
            try:
                self.serp_used += 1
                res = self._serp(route, to, dep, ret)
                self.stats["serp"] += 1
                if res:
                    return res
            except Exception as e:  # noqa: BLE001
                print(f"  SerpApi 失敗 ({to} {dep}/{ret}): {e}", file=sys.stderr)

        self.stats["fail"] += 1
        return None

    def _fast(self, route, to, dep, ret):
        from fast_flights import FlightQuery, Passengers, create_query, get_flights

        legs = [FlightQuery(date=dep, from_airport=route["from"], to_airport=to)]
        if ret:
            legs.append(FlightQuery(date=ret, from_airport=to, to_airport=route["from"]))
        q = create_query(
            flights=legs,
            trip="round-trip" if ret else "one-way",
            seat=route.get("seat", "economy"),
            passengers=Passengers(adults=route.get("adults", 1)),
            language="zh-TW",
            currency="TWD",
        )
        out = []
        for f in get_flights(q):
            if not f.price:
                continue
            out.append({
                "price": int(f.price),
                "airlines": list(dict.fromkeys(f.airlines or [])) or ["未知"],
                "stops": max(len(f.flights) - 1, 0),
            })
        return out

    def _serp(self, route, to, dep, ret):
        import requests

        params = {
            "engine": "google_flights",
            "departure_id": route["from"],
            "arrival_id": to,
            "outbound_date": dep,
            "type": "1" if ret else "2",
            "currency": "TWD",
            "hl": "zh-tw",
            "gl": "tw",
            "adults": route.get("adults", 1),
            "api_key": self.serp_key,
        }
        if ret:
            params["return_date"] = ret
        r = requests.get("https://serpapi.com/search.json", params=params, timeout=60)
        r.raise_for_status()
        data = r.json()
        out = []
        for opt in (data.get("best_flights") or []) + (data.get("other_flights") or []):
            if not opt.get("price"):
                continue
            segs = opt.get("flights") or []
            names = [s.get("airline") for s in segs if s.get("airline")]
            out.append({
                "price": int(opt["price"]),
                "airlines": list(dict.fromkeys(names)) or ["未知"],
                "stops": max(len(segs) - 1, 0),
            })
        return out


# ---------- 主流程 ----------

def combos(route: dict):
    """列出這條航線要查的所有組合：(kind, to, dep, ret)。"""
    for d in daterange(route["depart_from"], route["depart_to"]):
        for to in route["to"]:
            if route.get("trip", "round-trip") == "round-trip":
                for stay in route.get("stay_days", [5]):
                    yield ("rt", to, d.isoformat(), (d + timedelta(days=stay)).isoformat())
            if route.get("trip") == "one-way" or route.get("also_one_way"):
                yield ("ow", to, d.isoformat(), None)


def cell_key(kind, to, dep, ret):
    return f"{kind}|{to}|{dep}|{ret or ''}"


def summarize(cells: dict, kind: str) -> dict:
    """從所有格子算出：最低價、各家航空最低價、前幾便宜的日期。"""
    rows = [dict(v, key=k) for k, v in cells.items() if k.startswith(kind + "|") and v.get("options")]
    by_airline: dict[str, dict] = {}
    flat = []
    for row in rows:
        _, to, dep, ret = row["key"].split("|")
        for opt in row["options"]:
            item = {"price": opt["price"], "airlines": opt["airlines"], "stops": opt["stops"],
                    "to": to, "dep": dep, "ret": ret or None,
                    "link": gf_link(row.get("from", ""), to, dep, ret or None)}
            flat.append(item)
            name = "、".join(opt["airlines"])
            if name not in by_airline or opt["price"] < by_airline[name]["price"]:
                by_airline[name] = item
    flat.sort(key=lambda x: x["price"])
    best = flat[0] if flat else None
    # 前 5 便宜的「日期組合」（同一組日期只留最便宜那筆）
    seen, top = set(), []
    for it in flat:
        k = (it["to"], it["dep"], it["ret"])
        if k in seen:
            continue
        seen.add(k)
        top.append(it)
        if len(top) == 5:
            break
    airlines = sorted(by_airline.items(), key=lambda kv: kv[1]["price"])
    return {
        "min": best["price"] if best else None,
        "best": best,
        "top": top,
        "byAirline": [dict(v, name=k) for k, v in airlines],
        "coverage": len(rows),
    }


def check_route(route: dict, store: dict, fetcher: Fetcher, today: date) -> dict:
    rid = route["id"]
    rs = store.setdefault(rid, {"cells": {}, "history": [], "lastNotified": None})
    all_combos = list(combos(route))
    valid_keys = {cell_key(*c) for c in all_combos}
    # 刪掉已經不在設定範圍內的舊資料
    rs["cells"] = {k: v for k, v in rs["cells"].items() if k in valid_keys}

    # 今天輪到的那一批，加上從沒查過的
    batch_no = today.toordinal() % BATCHES
    todo = [c for i, c in enumerate(all_combos)
            if i % BATCHES == batch_no or cell_key(*c) not in rs["cells"]]
    # 已經出發過的日期不用查
    todo = [c for c in todo if date.fromisoformat(c[2]) >= today]
    print(f"[{route['name']}] 共 {len(all_combos)} 組，今天查 {len(todo)} 組")

    for kind, to, dep, ret in todo:
        res = fetcher.search(route, to, dep, ret)
        if res is None:
            continue
        rs["cells"][cell_key(kind, to, dep, ret)] = {
            "from": route["from"], "checked": today.isoformat(), "options": res,
        }

    # 舊格子補上出發地（連結要用）
    for v in rs["cells"].values():
        v.setdefault("from", route["from"])

    rt = summarize(rs["cells"], "rt")
    ow = summarize(rs["cells"], "ow")
    main = rt if route.get("trip", "round-trip") == "round-trip" else ow

    entry = {
        "date": today.isoformat(),
        "min": main["min"],
        "owMin": ow["min"],
        "byAirline": {a["name"]: a["price"] for a in main["byAirline"]},
    }
    rs["history"] = [h for h in rs["history"] if h["date"] != entry["date"]] + [entry]
    cutoff = (today - timedelta(days=HISTORY_DAYS)).isoformat()
    rs["history"] = [h for h in rs["history"] if h["date"] >= cutoff]

    rs["latest"] = {"roundTrip": rt, "oneWay": ow, "checkedAt": datetime.now(TW).isoformat(timespec="minutes")}
    return rs


def should_notify(route: dict, rs: dict) -> str | None:
    hist = rs["history"]
    now = hist[-1]["min"] if hist else None
    if now is None:
        return None
    last = rs.get("lastNotified")
    # 價格回升超過 5%，重置通知門檻
    if last is not None and now > last * 1.05:
        rs["lastNotified"] = None
        last = None
    if last is not None and now >= last:
        return None
    window_start = (date.fromisoformat(hist[-1]["date"]) - timedelta(days=LOW_WINDOW_DAYS)).isoformat()
    past = [h["min"] for h in hist[:-1] if h["min"] is not None and h["date"] >= window_start]
    reasons = []
    if now <= route.get("target", 0):
        reasons.append(f"低於你的目標價 {fmt(route['target'])}")
    if past and now < min(past):
        reasons.append(f"是近 {LOW_WINDOW_DAYS} 天最低價（之前最低 {fmt(min(past))}）")
    return "，而且".join(reasons) if reasons else None


def send_email(subject: str, body: str) -> None:
    user = os.environ.get("GMAIL_USER", "").strip()
    pw = os.environ.get("GMAIL_APP_PASSWORD", "").replace(" ", "").strip()
    to = os.environ.get("NOTIFY_TO", "").strip() or user
    if not user or not pw:
        print("沒有設定 GMAIL_USER / GMAIL_APP_PASSWORD，略過寄信")
        print(subject + "\n" + body)
        return
    msg = MIMEText(body, "plain", "utf-8")
    msg["Subject"] = subject
    msg["From"] = f"盯票 <{user}>"
    msg["To"] = to
    with smtplib.SMTP_SSL("smtp.gmail.com", 465, timeout=60) as s:
        s.login(user, pw)
        s.sendmail(user, [to], msg.as_string())
    print(f"已寄信給 {to}")


def build_email(route: dict, rs: dict, reason: str) -> tuple[str, str]:
    best = rs["latest"]["roundTrip" if route.get("trip", "round-trip") == "round-trip" else "oneWay"]["best"]
    price = best["price"]
    when = best["dep"] + (f" 去 / {best['ret']} 回" if best["ret"] else "（單程）")
    subject = f"✈️ {route['name']} 降到 {fmt(price)}！"
    lines = [
        f"{route['name']} 現在最低 {fmt(price)}，{reason}。",
        "",
        f"航空公司：{'、'.join(best['airlines'])}",
        f"日期：{when}",
        f"抵達機場：{best['to']}",
        f"轉機：{'直飛' if best['stops'] == 0 else str(best['stops']) + ' 次'}",
        "",
        f"去 Google Flights 看：{best['link']}",
    ]
    if SITE_URL:
        lines.append(f"盯票網站：{SITE_URL}#/route/{route['id']}")
    lines += ["", "價格以航空公司或訂票網站實際顯示為準。"]
    return subject, "\n".join(lines)


def main() -> int:
    routes = json.loads(ROUTES_FILE.read_text(encoding="utf-8"))
    data = json.loads(DATA_FILE.read_text(encoding="utf-8")) if DATA_FILE.exists() else {}
    store = data.setdefault("routes", {})
    fetcher = Fetcher()
    today = today_tw()

    ids = {r["id"] for r in routes}
    for rid in list(store):
        if rid not in ids:
            del store[rid]

    for route in routes:
        rs = check_route(route, store, fetcher, today)
        reason = should_notify(route, rs)
        if reason:
            subject, body = build_email(route, rs, reason)
            try:
                send_email(subject, body)
                rs["lastNotified"] = rs["history"][-1]["min"]
            except Exception as e:  # noqa: BLE001
                print(f"寄信失敗：{e}", file=sys.stderr)

    data["updated"] = datetime.now(TW).isoformat(timespec="minutes")
    DATA_FILE.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"完成：fast-flights {fetcher.stats['fast']} 次、SerpApi {fetcher.stats['serp']} 次、失敗 {fetcher.stats['fail']} 次")
    if fetcher.stats["fast"] == 0 and fetcher.stats["serp"] == 0 and fetcher.stats["fail"] > 0:
        print("這次完全沒查到價格，請看上面的錯誤訊息", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
