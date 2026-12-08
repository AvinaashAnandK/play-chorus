"""Copy Chorus's boards and styles from the main project into the Devvit app.

Reads   ../data/feud.json, ../data/feud_7d.json, ../v3/base.css, ../v3/riso.css, ../deploy-v3/img/chorus.png
Writes  public/days/N.json       the three boards of day N (only the fields the game shows)
        src/client/index.json    category per thread, for the cover and archive
        src/shared/days.json     thread ids per day, shared with the server
        public/game.css          base.css + riso.css, unchanged
        public/img/chorus.webp   logo, resized for the post
        assets/icon.png          1024x1024 app icon

Board data is copied as is: no label, key, score or comment is changed here.
Run from devvit-chorus/:  python3 tools/sync_from_v3.py
"""
import json
import pathlib

app = pathlib.Path(__file__).resolve().parent.parent
root = app.parent

# Same day order as build_v3.py: the 9 original threads (3 days), then the 7-day plan.
ORIGINAL_DAYS = [["1vvsof7", "1lnave0", "1x66wj9"], ["1n1uiw9", "1r7uzl8", "1puki1h"], ["1lnd05b", "1qcw2v5", "1ohom5j"]]

feud = json.loads((root / "data/feud.json").read_text())
plan = json.loads((root / "data/feud_7d.json").read_text())
have = {t["id"] for t in feud}
threads = feud + [t for t in plan["threads"] if t["id"] not in have]
days = ORIGINAL_DAYS + plan["days"]
by_id = {t["id"]: t for t in threads}
assert all(i in by_id for d in days for i in d), "a scheduled thread is missing its board"
assert len(days) == 10 and all(len(d) == 3 for d in days), days


def answer(a):
    top = a["top"]
    return {"label": a["label"], "keys": a["keys"], "n": a["n"],
            "top": {"score": top["score"], "body": top["body"], "url": top["url"]}}


def egg(e):
    return {"label": e["label"], "keys": e["keys"], "score": e["score"], "top": {"url": e["top"]["url"]}}


out = []
for day in days:
    for tid in day:
        t = by_id[tid]
        out.append({
            "id": t["id"], "prompt": t["prompt"], "category": t["category"],
            "thread_title": t["thread_title"], "thread_url": t["thread_url"],
            "subreddit": t["subreddit"], "num_comments": t["num_comments"],
            "hint": t.get("hint") or "",
            "board": [answer(a) for a in t["board"]],
            "deep_cuts": [answer(a) for a in t["deep_cuts"]],
            "eggs": [egg(e) for e in t.get("eggs") or []],
        })

# One file per day, fetched when that day is opened, so the game starts without downloading all 30 boards.
(app / "public/days").mkdir(parents=True, exist_ok=True)
by_out = {t["id"]: t for t in out}
size = 0
for n, day in enumerate(days):
    f = app / f"public/days/{n}.json"
    f.write_text(json.dumps([by_out[i] for i in day], ensure_ascii=False, separators=(",", ":")))
    size += f.stat().st_size
# Category per thread, for the cover and the archive list (no answers in here).
(app / "src/client/index.json").write_text(json.dumps({t["id"]: t["category"] for t in out}, ensure_ascii=False))
(app / "src/shared/days.json").write_text(json.dumps(days))
(app / "public/game.css").write_text((root / "v3/base.css").read_text() + "\n\n" + (root / "v3/riso.css").read_text())
print(f"{len(out)} threads, {len(days)} days -> public/days/0.json to {len(days) - 1}.json ({size:,} bytes in total)")

try:
    from PIL import Image
    logo = Image.open(root / "deploy-v3/img/chorus.png").convert("RGBA")
    small = logo.resize((420, round(420 * logo.height / logo.width)), Image.LANCZOS)
    (app / "public/img").mkdir(parents=True, exist_ok=True)
    small.save(app / "public/img/chorus.webp", "WEBP", quality=76, method=6)
    icon = Image.new("RGBA", (1024, 1024), "#fffbf0")
    fit = logo.resize((880, round(880 * logo.height / logo.width)), Image.LANCZOS)
    icon.alpha_composite(fit, ((1024 - fit.width) // 2, (1024 - fit.height) // 2))
    (app / "assets").mkdir(exist_ok=True)
    # Devvit caps the icon at 500 KB; the riso grain needs a palette to get under it.
    icon.convert("RGB").quantize(colors=96, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.FLOYDSTEINBERG).save(app / "assets/icon.png", optimize=True)
    assert (app / "assets/icon.png").stat().st_size <= 500_000, "icon over Devvit's 500 KB limit"
    print("logo -> public/img/chorus.webp", (app / "public/img/chorus.webp").stat().st_size, "bytes; icon -> assets/icon.png")
except ImportError:
    print("Pillow not installed: logo and icon left as they are")
