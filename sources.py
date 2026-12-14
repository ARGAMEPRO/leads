#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Дополнительные источники лидов: 2ГИС и Google Places.

Оба работают через официальные API и ключи (передаются флагами или env):
  TWOGIS_KEY       — ключ каталога 2ГИС
  GOOGLE_MAPS_KEY  — ключ Google Places API (New)

Без ключа источник просто пропускается, парсер продолжает работать на Яндексе.
"""

import json
import os
import re
import time
import urllib.parse
import urllib.request

UA = "lead-finder/2.0"
TWOGIS_URL = "https://catalog.api.2gis.ru/3.0/items"
GOOGLE_URL = "https://places.googleapis.com/v1/places:searchText"
GOOGLE_FIELDS = ",".join([
    "places.displayName", "places.formattedAddress", "places.internationalPhoneNumber",
    "places.websiteUri", "places.rating", "places.userRatingCount",
    "places.regularOpeningHours", "places.location",
])


def _get_json(url, timeout=25):
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8", "replace"))


def _post_json(url, payload, headers, timeout=25):
    req = urllib.request.Request(url, data=json.dumps(payload).encode("utf-8"),
                                 headers=dict({"Content-Type": "application/json",
                                               "User-Agent": UA}, **headers))
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8", "replace"))


def _digits(s):
    return re.sub(r"\D", "", s or "")


def norm_name(s):
    s = (s or "").lower().replace("ё", "е")
    s = re.sub(r"[«»\"'`]", "", s)
    s = re.sub(r"\b(ооо|ип|ао|зао|пао)\b", "", s)
    s = re.sub(r"[^a-zа-я0-9]+", " ", s)
    return re.sub(r"\s+", " ", s).strip()


def house(s):
    m = re.search(r"(\d+[a-zа-я]?(?:[/\-]\d+[a-zа-я]?)?)", s or "", re.I)
    return m.group(1).lower() if m else ""


def _mk(name, address, phones=None, site="", hours="", rating=None, reviews=0,
        categories=None, lat=None, lon=None, source="", source_id=""):
    name = (name or "").strip()
    address = (address or "").strip()
    phones = [p for p in (phones or []) if p]
    site = (site or "").strip()
    cats = categories or []
    item = {
        "id": f"{source}:{source_id or norm_name(name)}",
        "name": name, "address": address, "fullAddress": address,
        "categories": cats[:3], "phones": phones, "rating": rating or 0,
        "reviews": reviews or 0, "ratings": 0, "hours": hours or "",
        "socials": [], "contacts": [], "email": "", "has_site": bool(site),
        "site": site, "sources": [source], "source_ids": {source: str(source_id or "")},
        "lat": lat, "lon": lon, "yandex": "https://yandex.ru/maps/?text=" + urllib.parse.quote(f"{name} {address}"),
    }
    return item


def resolve_2gis_city(city_name, key):
    url = ("https://catalog.api.2gis.ru/2.0/region/search?q=" +
           urllib.parse.quote(city_name) + "&key=" + urllib.parse.quote(key))
    try:
        data = _get_json(url)
        items = ((data.get("result") or {}).get("items") or [])
        if items:
            return str(items[0].get("id") or "")
    except Exception:
        pass
    return ""


def fetch_2gis(query, city_name, key, city_id="", page_size=30):
    if not key:
        return []
    if not city_id:
        city_id = resolve_2gis_city(city_name, key)
    params = {
        "q": query, "page_size": str(page_size), "key": key,
        "fields": "items.point,items.address,items.contact_groups,items.schedule,items.rubrics,items.reviews",
    }
    if city_id:
        params["city_id"] = city_id
    data = _get_json(TWOGIS_URL + "?" + urllib.parse.urlencode(params))
    out = []
    for it in ((data.get("result") or {}).get("items") or []):
        name = it.get("name") or ""
        addr = it.get("address_name") or ""
        point = it.get("point") or {}
        phones, sites = [], []
        for grp in it.get("contact_groups") or []:
            for c in grp.get("contacts") or []:
                if c.get("type") == "phone" and c.get("value"):
                    phones.append(c["value"])
                if c.get("type") in ("website", "url") and c.get("value"):
                    sites.append(c["value"])
        sched = it.get("schedule") or {}
        hours = sched.get("text") or ""
        rev = it.get("reviews") or {}
        rub = [r.get("name") for r in (it.get("rubrics") or []) if r.get("name")]
        out.append(_mk(name, addr, phones, sites[0] if sites else "", hours,
                       rev.get("rating"), rev.get("review_count"), rub,
                       point.get("lat"), point.get("lon"), "2gis", it.get("id")))
    return out


def fetch_google(query, city_name, key, page_size=20):
    if not key:
        return []
    payload = {"textQuery": f"{query} {city_name}", "languageCode": "ru", "maxResultCount": page_size}
    data = _post_json(GOOGLE_URL, payload, {
        "X-Goog-Api-Key": key, "X-Goog-FieldMask": GOOGLE_FIELDS,
    })
    out = []
    for p in (data.get("places") or []):
        name = ((p.get("displayName") or {}).get("text") or "").strip()
        addr = p.get("formattedAddress") or ""
        phones = [p.get("internationalPhoneNumber")] if p.get("internationalPhoneNumber") else []
        hours = ""
        wd = ((p.get("regularOpeningHours") or {}).get("weekdayDescriptions") or [])
        if wd:
            hours = "; ".join(wd)
        loc = p.get("location") or {}
        out.append(_mk(name, addr, phones, p.get("websiteUri") or "", hours,
                       p.get("rating"), p.get("userRatingCount"), [],
                       loc.get("latitude"), loc.get("longitude"), "google", p.get("id")))
    return out


def _same(a, b):
    """Одна и та же организация по названию и дому/адресу."""
    if norm_name(a.get("name")) != norm_name(b.get("name")):
        return False
    ha, hb = house(a.get("address")), house(b.get("address"))
    if ha and hb:
        return ha == hb
    aa = norm_name(a.get("address"))
    bb = norm_name(b.get("address"))
    return bool(aa and bb and (aa in bb or bb in aa))


def merge(yandex, external):
    """Сверяет записи: одна организация из разных источников склеивается."""
    ext = list(external)
    used = [False] * len(ext)
    out = []
    for y in yandex:
        match = None
        for i, e in enumerate(ext):
            if not used[i] and _same(y, e):
                match = (i, e)
                break
        if match:
            i, e = match
            used[i] = True
            y["sources"] = sorted(set((y.get("sources") or ["yandex"]) + e.get("sources", [])))
            y.setdefault("source_ids", {})["yandex"] = str(y.get("id", ""))
            y["source_ids"].update(e.get("source_ids") or {})
            y["sources_count"] = len(y["sources"])
            y["verified"] = y["sources_count"] >= 2
            # телефоны и сайты объединяем, сайт важнее соцсети
            phones = list(dict.fromkeys((y.get("phones") or []) + (e.get("phones") or [])))
            y["phones"] = phones
            if e.get("site") and not y.get("has_site"):
                y["site"] = e["site"]; y["has_site"] = True
            if not y.get("hours") and e.get("hours"):
                y["hours"] = e["hours"]
            if (e.get("reviews") or 0) > (y.get("reviews") or 0):
                y["rating"] = e.get("rating") or y.get("rating")
                y["reviews"] = e.get("reviews")
            y["categories"] = list(dict.fromkeys((y.get("categories") or []) + (e.get("categories") or [])))[:3]
        else:
            y.setdefault("sources", ["yandex"])
            y["sources_count"] = len(set(y["sources"]))
            y["verified"] = y["sources_count"] >= 2
        out.append(y)
    for i, e in enumerate(ext):
        if used[i]:
            continue
        e["sources_count"] = len(set(e.get("sources") or []))
        e["verified"] = e["sources_count"] >= 2
        out.append(e)
    return out


def collect(queries, city_name, use_2gis, use_google, key_2gis, key_google, delay=0.3, log=print):
    """Собирает 2ГИС и Google параллельно по всем запросам."""
    from concurrent.futures import ThreadPoolExecutor, as_completed
    jobs = []
    for q in queries:
        if use_2gis and key_2gis:
            jobs.append(("2gis", q))
        if use_google and key_google:
            jobs.append(("google", q))
    records = []
    if not jobs:
        return records
    city_2gis = resolve_2gis_city(city_name, key_2gis) if (use_2gis and key_2gis) else ""
    with ThreadPoolExecutor(max_workers=6) as pool:
        futures = {}
        for src, q in jobs:
            if src == "2gis":
                fut = pool.submit(fetch_2gis, q, city_name, key_2gis, city_2gis)
            else:
                fut = pool.submit(fetch_google, q, city_name, key_google)
            futures[fut] = (src, q)
        for fut in as_completed(futures):
            src, q = futures[fut]
            try:
                got = fut.result()
                records.extend(got)
                log(f"  {src}: {q} — {len(got)}")
            except Exception as exc:  # noqa: BLE001
                log(f"  ! {src}: {q}: {exc}")
            time.sleep(delay)
    # дедуп внутри внешних источников
    uniq = {}
    for r in records:
        k = (norm_name(r.get("name")), house(r.get("address")))
        prev = uniq.get(k)
        if not prev or (r.get("reviews") or 0) > (prev.get("reviews") or 0):
            if prev:
                r["sources"] = sorted(set(r.get("sources", []) + prev.get("sources", [])))
            uniq[k] = r
    return list(uniq.values())
