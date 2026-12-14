#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Сборщик лидов из Яндекс Карт.

Ищет организации по категориям, заходит в карточку каждой и оставляет только те,
у которых нет сайта. Складывает результат в data/leads.json и data/leads.js.

Только стандартная библиотека. Запуск:
    python3 parser.py --city 8/kursk --queries кофейни кондитерские пекарни
    python3 parser.py --limit 40 --refresh
"""

import argparse
import gzip
import json
import os
import random
import re
import sys
import time
import urllib.parse
import urllib.request

import sources

UA = ("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")
BASE = "https://yandex.ru/maps"
DATA_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "data")
CACHE = os.path.join(DATA_DIR, "cache")
MANIFEST = os.path.join(DATA_DIR, "index.json")

DEFAULT_QUERIES = [
    "кофейни", "кондитерские", "пекарни", "пекарня", "торты на заказ",
    "парикмахерские", "барбершоп", "маникюр", "ногтевая студия",
    "цветочные магазины", "автосервис", "шиномонтаж", "стоматология",
    "детский центр", "фитнес", "ателье", "химчистка", "магазин подарков",
    "мастерская", "ремонт обуви", "фотостудия", "ветклиника", "кафе",
]


def log(msg):
    print(msg, flush=True)


def fetch(url, retries=3, timeout=40):
    """GET с ретраями. Возвращает текст страницы."""
    last = None
    for attempt in range(retries):
        try:
            req = urllib.request.Request(url, headers={
                "User-Agent": UA,
                "Accept-Language": "ru,en;q=0.9",
                "Accept": "text/html,application/xhtml+xml",
                "Accept-Encoding": "gzip",
            })
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                raw = resp.read()
                if resp.headers.get("Content-Encoding") == "gzip":
                    raw = gzip.decompress(raw)
                text = raw.decode("utf-8", "replace")
                if len(text) < 5000:
                    raise RuntimeError("подозрительно короткий ответ")
                return text
        except Exception as exc:  # noqa: BLE001
            last = exc
            time.sleep(2 + attempt * 3)
    raise RuntimeError(f"не удалось загрузить {url}: {last}")


def extract_json_objects(html, marker):
    """Достаёт все JSON-объекты, внутри которых встречается marker."""
    out = []
    for m in re.finditer(re.escape(marker), html):
        start = html.rfind("{", 0, m.start())
        if start == -1:
            continue
        depth = 0
        i = start
        in_str = False
        esc = False
        while i < len(html):
            c = html[i]
            if in_str:
                if esc:
                    esc = False
                elif c == "\\":
                    esc = True
                elif c == '"':
                    in_str = False
            else:
                if c == '"':
                    in_str = True
                elif c == "{":
                    depth += 1
                elif c == "}":
                    depth -= 1
                    if depth == 0:
                        break
            i += 1
        try:
            out.append(json.loads(html[start:i + 1]))
        except Exception:  # noqa: BLE001
            continue
    return out


def search_url(city, query):
    return f"{BASE}/{city}/search/{urllib.parse.quote(query)}/"


def org_url(org_id):
    return f"{BASE}/org/{org_id}/"


def parse_hours(working_time):
    """[[{from,to}], ...] по дням недели -> строка вида 'пн 10:00-22:00'."""
    if not working_time:
        return ""
    days = ["пн", "вт", "ср", "чт", "пт", "сб", "вс"]
    parts = []
    for idx, day in enumerate(working_time[:7]):
        if not day:
            parts.append(f"{days[idx]} выходной")
            continue
        spans = []
        for span in day:
            f, t = span.get("from") or {}, span.get("to") or {}
            if not f or not t:
                continue
            spans.append(f"{f.get('hours', 0):02d}:{f.get('minutes', 0):02d}"
                         f"-{t.get('hours', 0):02d}:{t.get('minutes', 0):02d}")
        if spans:
            parts.append(f"{days[idx]} " + ", ".join(spans))
    if not parts:
        return ""
    # сжимаем одинаковые дни: пн-вс 10:00-22:00
    values = [p.split(" ", 1)[1] for p in parts]
    if len(set(values)) == 1:
        return f"пн-вс {values[0]}"
    if len(set(values[:5])) == 1:
        merged = [f"пн-пт {values[0]}", f"сб-вс {values[5]}" if values[5] == values[6] else
                  ", ".join(f"{days[i]} {values[i]}" for i in range(5, 7))]
        return ", ".join(merged)
    return ", ".join(parts)


def features_map(features):
    out = {}
    for f in features or []:
        fid = f.get("id")
        if not fid:
            continue
        if f.get("type") == "bool":
            if f.get("value"):
                out[fid] = f.get("name") or fid
        elif f.get("value"):
            out[fid] = f"{f.get('name') or fid}: {f['value']}"
    return out


def collect_from_search(text, city_slug, query):
    items = extract_json_objects(text, '"type":"business"')
    out = []
    for item in items:
        cats = [c.get("name") for c in (item.get("categories") or []) if c.get("name")]
        socials = []
        for link in item.get("socialLinks") or []:
            href = link.get("href") or ""
            if href:
                socials.append({"type": link.get("type") or "", "url": href,
                                "title": link.get("readableHref") or ""})
        out.append({
            "id": str(item.get("id")),
            "name": item.get("title") or item.get("shortTitle") or "",
            "address": item.get("address") or "",
            "fullAddress": item.get("fullAddress") or "",
            "categories": cats,
            "phones": [p.get("number") for p in (item.get("phones") or []) if p.get("number")],
            "rating": round((item.get("ratingData") or {}).get("ratingValue") or 0, 1),
            "reviews": (item.get("ratingData") or {}).get("reviewCount") or 0,
            "ratings": (item.get("ratingData") or {}).get("ratingCount") or 0,
            "hours": (item.get("workingTimeText") or "").replace(";", ",").strip(),
            "socials": socials,
            "urls": item.get("urls") or [],
            "coords": item.get("coordinates") or [],
            "query": query,
            "city": city_slug,
        })
    return out


def collect_card(text, org):
    """Проверяет карточку организации: есть ли в ней ссылка на сайт."""
    emails = re.findall(r'mailto:([^"?\'&]+)', text)
    emails += re.findall(r'itemProp="email"[^>]*>([^<]+)<', text)
    clean = []
    for e in emails:
        e = e.strip().lower()
        if "@" in e and e not in clean and "yandex" not in e:
            clean.append(e)
    org["emails"] = clean

    site_links = re.findall(r'business-urls-view__link"\s+href="([^"]+)"', text)
    site_links = [u.replace("&amp;", "&") for u in site_links if u]
    org["sites"] = site_links
    org["has_site"] = bool(site_links)
    org["site"] = site_links[0] if site_links else ""

    if not org.get("hours"):
        blocks = extract_json_objects(text, '"workingTimeText"')
        for b in blocks:
            if str(b.get("id")) == org["id"] and b.get("workingTimeText"):
                org["hours"] = str(b["workingTimeText"]).replace(";", ",")
                break
    return org


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--city", default="8/kursk", help="город в урле карт, например 8/kursk")
    ap.add_argument("--city-name", default="Курск", help="название города для интерфейса")
    ap.add_argument("--city-slug", default="kursk", help="имя файла с данными, латиницей")
    ap.add_argument("--queries", nargs="*", default=DEFAULT_QUERIES)
    ap.add_argument("--queries-file", default="", help="файл со списком запросов, по одному в строке")
    ap.add_argument("--limit", type=int, default=120, help="сколько карточек максимум проверить")
    ap.add_argument("--delay", type=float, default=1.4, help="пауза между запросами, сек")
    ap.add_argument("--refresh", action="store_true", help="не использовать кэш карточек")
    ap.add_argument("--with-site", action="store_true", help="устарело, сайты сохраняются всегда")
    ap.add_argument("--only-no-site", action="store_true", help="в файл писать только организации без сайта")
    ap.add_argument("--sources", default="yandex,2gis,google",
                    help="источники через запятую: yandex,2gis,google")
    ap.add_argument("--2gis-key", dest="key_2gis", default=os.environ.get("TWOGIS_KEY", ""),
                    help="ключ каталога 2ГИС или env TWOGIS_KEY")
    ap.add_argument("--google-key", dest="key_google", default=os.environ.get("GOOGLE_MAPS_KEY", ""),
                    help="ключ Google Places API или env GOOGLE_MAPS_KEY")
    args = ap.parse_args()

    src_list = [x.strip().lower() for x in args.sources.split(",") if x.strip()]
    use_yandex = "yandex" in src_list
    use_2gis = "2gis" in src_list
    use_google = "google" in src_list
    if not use_yandex and not (use_2gis or use_google):
        log("нет источников: включите yandex, 2gis или google")
        return
    if use_2gis and not args.key_2gis:
        log("2ГИС: нет ключа (--2gis-key или TWOGIS_KEY), источник пропущен")
    if use_google and not args.key_google:
        log("Google: нет ключа (--google-key или GOOGLE_MAPS_KEY), источник пропущен")
    if not (use_yandex or (use_2gis and args.key_2gis) or (use_google and args.key_google)):
        log("нет доступных источников: добавьте ключ 2ГИС или Google либо включите yandex")
        return

    if args.queries_file:
        with open(args.queries_file, encoding="utf-8") as fh:
            extra = [line.strip() for line in fh if line.strip() and not line.startswith("#")]
        args.queries = extra

    os.makedirs(CACHE, exist_ok=True)

    found = []
    seen = set()
    for query in (args.queries if use_yandex else []):
        url = search_url(args.city, query)
        try:
            text = fetch(url)
        except Exception as exc:  # noqa: BLE001
            log(f"  ! {query}: {exc}")
            continue
        batch = collect_from_search(text, args.city, query)
        fresh = [b for b in batch if b["id"] not in seen]
        for b in fresh:
            seen.add(b["id"])
        found.extend(fresh)
        log(f"  {query}: {len(batch)} карточек, новых {len(fresh)}")
        time.sleep(args.delay)

    log(f"всего кандидатов: {len(found)}")

    leads = []
    checked = 0
    for org in found:
        if org.get("urls"):
            org["has_site"] = True
            org["site"] = org["urls"][0] or ""
            org.setdefault("sites", [org["site"]])
            if args.only_no_site:
                continue
            leads.append(org)
            continue

        if checked >= args.limit:
            continue

        cache_file = os.path.join(CACHE, f"{org['id']}.html")
        text = None
        if os.path.exists(cache_file) and not args.refresh:
            with open(cache_file, encoding="utf-8") as fh:
                text = fh.read()
        if text is None:
            try:
                text = fetch(org_url(org["id"]))
            except Exception as exc:  # noqa: BLE001
                log(f"  ! {org['name']}: {exc}")
                continue
            with open(cache_file, "w", encoding="utf-8") as fh:
                fh.write(text)
            time.sleep(args.delay + random.random() * 0.6)

        checked += 1
        try:
            org = collect_card(text, org)
        except Exception as exc:  # noqa: BLE001
            log(f"  ! {org['name']}: {exc}")
            continue

        if not org.get("name"):
            continue

        log(f"  {checked}. {org['name']:<28} сайт: {'да' if org['has_site'] else 'нет'}")
        if org["has_site"] and args.only_no_site:
            continue
        org["yandex"] = org_url(org["id"])
        leads.append(org)

    for lead in leads:
        lead.setdefault("sources", ["yandex"])
        lead.setdefault("source_ids", {}).setdefault("yandex", str(lead.get("id", "")))

    # 2ГИС и Google: собираем параллельно и сверяем с Яндексом
    if (use_2gis and args.key_2gis) or (use_google and args.key_google):
        log("сверяю с 2ГИС и Google…")
        external = sources.collect(args.queries, args.city_name, use_2gis, use_google,
                                   args.key_2gis, args.key_google, log=log)
        leads = sources.merge(leads, external)
        log(f"после сверки: {len(leads)} организаций")

    # одна организация могла прийти из нескольких запросов с разными id
    unique = {}
    for lead in leads:
        key = (lead.get("name", "").strip().lower(), (lead.get("address") or "").strip().lower())
        prev = unique.get(key)
        if prev is None or (lead.get("reviews") or 0) > (prev.get("reviews") or 0):
            unique[key] = lead
    leads = list(unique.values())
    leads.sort(key=lambda x: (-x["reviews"], -x["rating"]))

    # нормализуем контакты: тип -> человеческая подпись
    labels = {"telegram": "Telegram", "whatsapp": "WhatsApp", "vkontakte": "ВКонтакте",
              "instagram": "Instagram", "viber": "Viber", "youtube": "YouTube",
              "tiktok": "TikTok", "facebook": "Facebook", "max": "MAX", "twitter": "X"}
    for lead in leads:
        contacts = []
        for social in lead.get("socials") or []:
            kind = social.get("type") or ""
            url = (social.get("url") or "").strip()
            if not url:
                continue
            if url.startswith("//"):
                url = "https:" + url
            contacts.append({"type": kind, "label": labels.get(kind, kind or "ссылка"),
                             "url": url, "title": social.get("title") or ""})
        lead["contacts"] = contacts
        lead["yandex"] = org_url(lead["id"])
        lead["categories"] = lead.get("categories", [])[:3]
        lead["email"] = (lead.get("emails") or [""])[0] if lead.get("emails") else ""
        lead["has_site"] = bool(lead.get("has_site"))
        lead["site"] = lead.get("site") or ""

    payload = {"city": args.city_name, "slug": args.city_slug,
               "updated": time.strftime("%Y-%m-%d"), "count": len(leads), "items": leads}
    out_file = os.path.join(DATA_DIR, args.city_slug + ".json")
    with open(out_file, "w", encoding="utf-8") as fh:
        json.dump(payload, fh, ensure_ascii=False, indent=1)

    # манифест городов
    manifest = {"cities": []}
    if os.path.exists(MANIFEST):
        try:
            with open(MANIFEST, encoding="utf-8") as fh:
                manifest = json.load(fh)
        except Exception:  # noqa: BLE001
            manifest = {"cities": []}
    cities = [c for c in manifest.get("cities", []) if c.get("slug") != args.city_slug]
    cities.append({"slug": args.city_slug, "name": args.city_name,
                   "count": len(leads), "updated": payload["updated"],
                   "file": args.city_slug + ".json"})
    cities.sort(key=lambda c: c["name"])
    manifest["cities"] = cities
    with open(MANIFEST, "w", encoding="utf-8") as fh:
        json.dump(manifest, fh, ensure_ascii=False, indent=1)

    log(f"\nбез сайта: {len(leads)} из {checked} проверенных")
    log(f"файл: {out_file}")


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        sys.exit(130)
