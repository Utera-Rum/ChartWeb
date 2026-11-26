"""web/levels.js・web/tools.js・indicators.js の追加分が、chartapp（Python版）と一致するかを調べる正解データを作る。

chartapp の levels.py / price_header.py / signal_history.py / position_size.py / heikin.py / indicators.py で計算した結果を
tests/tools_fixture.json に書く。tests/parity.html がこれを読んで突き合わせる。通信はしない（乱数で作ったデータ）。

使い方: <chartappの.venvのpython> tests/make_tools_fixture.py
        （chartapp の場所は環境変数 CHARTAPP_DIR で変えられる。既定は Z:\\UlteraProjects\\chartapp）
"""
import json
import math
import os
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

import numpy as np
import pandas as pd

CHARTAPP = Path(os.environ.get("CHARTAPP_DIR", r"Z:\UlteraProjects\chartapp"))
sys.path.insert(0, str(CHARTAPP))
sys.path.insert(0, str(Path(__file__).resolve().parent))
import heikin  # noqa: E402
import indicators as IND  # noqa: E402
import levels as LV  # noqa: E402
import position_size as PS  # noqa: E402
import price_header as PH  # noqa: E402
import signal_history as SH  # noqa: E402
import signals as SIG  # noqa: E402
from make_fixture import clean, make_candles  # noqa: E402

OUT = Path(__file__).resolve().parent / "tools_fixture.json"
JST = timezone(timedelta(hours=9))


def rows(df, start, step):
    return [{"time": int(start + i * step), "open": float(r.open), "high": float(r.high), "low": float(r.low), "close": float(r.close), "volume": float(r.volume)}
            for i, r in enumerate(df.itertuples())]


def frame(candles):
    df = pd.DataFrame(candles)
    df["time"] = pd.to_datetime(df["time"], unit="s", utc=True).dt.tz_convert("Asia/Tokyo")
    return df


def jst(*a):
    return datetime(*a, tzinfo=JST).timestamp()


def indicator_cases():
    out = []
    for name, kind, n, seed in (("walk", "walk", 300, 11), ("trend", "trend", 260, 12), ("wave", "wave", 300, 13)):
        c = rows(make_candles(kind, n, seed), 1_700_000_000, 3600)
        d = IND.compute(frame(c))
        states = []
        for i in list(range(0, 8)) + list(range(20, n, 7)) + [n - 1]:
            st = heikin.state(d.iloc[:i + 1])
            states.append({"i": i, "state": None if st is None else {"color": st["color"], "run": st["run"], "flipped": st["flipped"], "strength": st["strength"], "prevRun": st["prev_run"]},
                           "text": heikin.text(st)})
        out.append({"name": name, "candles": c,
                    "expected": {"atr": clean(d["atr"]), "tenkan": clean(d["tenkan"]), "kijun": clean(d["kijun"]),
                                 "haOpen": clean(d["ha_open"]), "haHigh": clean(d["ha_high"]), "haLow": clean(d["ha_low"]), "haClose": clean(d["ha_close"])},
                    "ha": states})
    return out


def level_cases():
    out = []
    start = int(datetime(2025, 3, 1, 0, 0, tzinfo=timezone.utc).timestamp())       # bitbankの日足は 00:00 UTC（日本時間9時）始まり
    daily = rows(make_candles("walk", 640, 21), start, 86400)
    df = frame(daily)
    last_start = daily[-1]["time"]
    nows = [last_start + 3600, last_start + 86400, last_start + 86400 * 3,
            jst(2026, 11, 2, 0, 30), jst(2026, 11, 2, 9, 30), jst(2026, 11, 1, 23, 59), jst(2026, 10, 1, 0, 0), jst(2026, 1, 5, 12, 0),
            jst(2025, 3, 2, 12, 0), jst(2025, 2, 1, 0, 0)]
    times = [int(nows[0] - 3600 * k) for k in range(240, -1, -1)] + [last_start + 86400 * 2]
    times += [start - 86400, start, start + 86400 * 49, start + 86400 * 50, start + 86400 * 201, start + 86400 * 400]   # 移動平均が足りない所・出始める所
    times = sorted(times)
    for now in nows:
        out.append({"now": now, "prev": LV.prev_levels(df, now),
                    "htf1d": {str(p): clean(v) for p, v in LV.htf_ma(times, df, (50, 200), "1d", now).items()},
                    "htf1w": {str(p): clean(v) for p, v in LV.htf_ma(times, df, (20, 50), "1w", now).items()}})
    gap = [c for i, c in enumerate(daily) if not (600 <= i < 612 or i % 37 == 5)]      # 抜けのある日足
    for now in (nows[0], jst(2026, 11, 2, 0, 30)):
        out.append({"now": now, "gap": True, "prev": LV.prev_levels(frame(gap), now),
                    "htf1d": {str(p): clean(v) for p, v in LV.htf_ma(times, frame(gap), (50, 200), "1d", now).items()},
                    "htf1w": {str(p): clean(v) for p, v in LV.htf_ma(times, frame(gap), (20, 50), "1w", now).items()}})
    return {"daily": daily, "gapDaily": gap, "times": times, "cases": out}


def profile_cases():
    out = []
    flat = rows(make_candles("walk", 200, 31), 1_700_000_000, 3600)
    for i in range(0, 200, 9):                        # 高値＝安値の足
        flat[i].update(high=flat[i]["close"], low=flat[i]["close"], open=flat[i]["close"])
    sets = [("walk", rows(make_candles("walk", 600, 32), 1_700_000_000, 3600)), ("wave", rows(make_candles("wave", 500, 33), 1_700_000_000, 3600)),
            ("flat bars", flat), ("one price", [dict(flat[0], high=5.0, low=5.0)] * 5)]
    for name, c in sets:
        vp = LV.volume_profile(frame(c))
        out.append({"name": name, "candles": c,
                    "expected": None if vp is None else {"edges": clean(vp["edges"]), "volumes": clean(vp["volumes"]), "poc": vp["poc"], "vah": vp["vah"], "val": vp["val"], "total": vp["total"]}})
    return out


def wall_cases():
    rng = np.random.default_rng(41)
    out = []
    for name, last, tick in (("btc", 9_628_577.0, 137.0), ("sol", 11_270.0, 1.3), ("small", 0.6941, 0.0001)):
        bids = [[f"{last - tick * (i + 1) * 3:.6f}", f"{q:.4f}"] for i, q in enumerate(rng.exponential(1.0, 200))]
        asks = [[f"{last + tick * (i + 1) * 3:.6f}", f"{q:.4f}"] for i, q in enumerate(rng.exponential(1.0, 200))]
        for k in (7, 40, 41, 133):
            bids[k][1] = "35.0"
            asks[k + 3][1] = "22.5"
        bids.append(["x", "1"])
        asks.append([f"{last * 1.5:.4f}", "999"])       # 範囲の外
        out.append({"name": name, "bids": bids, "asks": asks, "last": last, "expected": LV.order_walls(bids, asks, last)})
    out.append({"name": "few", "bids": [["99", "1"], ["98", "2"]], "asks": [], "last": 100.0, "expected": LV.order_walls([["99", "1"], ["98", "2"]], [], 100.0)})
    return out


def cost_cases():
    args = [(100.0, 2.0, 110.0, 5.0), (100.0, 2.0, 110.0, None), (100.0, 1.0, None, 5.0), (8.0, 1.0, 9.0, 5.0), (0.0, 1.0, 9.0, 1.0), (100.0, 0.0, 9.0, 1.0)]
    out = []
    for a in args:
        r = LV.cost_levels(*a)
        out.append({"args": a, "expected": None if r is None else {"cost": r["cost"], "qty": r["qty"], "pnlPct": r["pnl_pct"], "stop": r["stop"], "target": r["target"]}})
    return out


def header_cases():
    out = []
    for tf, dur, n in (("1m", 60, 600), ("1m", 60, 30), ("5m", 300, 600), ("1h", 3600, 600), ("1h", 3600, 24), ("1h", 3600, 25), ("4h", 14400, 100), ("1d", 86400, 50), ("1w", 604800, 40), ("1h", 3600, 1)):
        c = rows(make_candles("wave", max(n, 2), 51 + n), 1_700_000_000, dur)[:n]
        for basis in ("bar", "day"):
            r = PH.header_data(frame(c) if c else None, tf, dur, basis)
            out.append({"tf": tf, "dur": dur, "basis": basis, "candles": c,
                        "expected": None if r is None else {"last": r["last"], "diff": r["diff"], "pct": r["pct"], "basisName": r["basis_name"], "hi": r["hi"], "lo": r["lo"], "rangeName": r["range_name"]}})
    return out


def history_cases():
    out = []
    for name, kind, n, seed in (("wave", "wave", 700, 61), ("walk", "walk", 700, 62), ("few", "walk", 220, 63)):
        c = rows(make_candles(kind, n, seed), 1_700_000_000, 3600)
        d = IND.compute(frame(c))
        ev = SIG.evaluate(d, SIG.Params())
        n_closed = n - 1
        got = SH.history(d, ev, n_closed)
        s = SH.summarize(got)
        out.append({"name": name, "candles": c, "signal": [int(x) for x in ev["signal"]], "nClosed": n_closed,
                    "expected": [{"i": r["i"], "side": r["side"], "price": r["price"], "m5": r["moves"][5], "m20": r["moves"][20], "until": r["until"], "untilBars": r["until_bars"],
                                  "win": None if r["win"] is None else bool(r["win"])} for r in got],
                    "summary": {k: {"n": v["n"], "judged": v["judged"], "wins": v["wins"], "winRate": v["win_rate"], "avg": v["avg"]} for k, v in s.items()}})
    return out


def size_cases():
    inputs = [
        dict(capital=1_000_000, riskPct=1, entry=9_600_000, stop=9_300_000, side=1, feePct=0.1, leverage=1),
        dict(capital=1_000_000, riskPct=2, entry=11_270, stop=11_800, side=-1, feePct=0.12, leverage=2),
        dict(capital=50_000, riskPct=20, entry=100, stop=99, side=1, feePct=0.12, leverage=1),
        dict(capital=1000, riskPct=1, entry=0.6941, stop=0.65, side=1, feePct=0, leverage=1),
        dict(capital=0, riskPct=1, entry=100, stop=90, side=1, feePct=0, leverage=1),
        dict(capital=100, riskPct=0, entry=100, stop=90, side=1, feePct=0, leverage=1),
        dict(capital=100, riskPct=101, entry=100, stop=90, side=1, feePct=0, leverage=1),
        dict(capital=100, riskPct=1, entry=100, stop=0, side=1, feePct=0, leverage=1),
        dict(capital=100, riskPct=1, entry=100, stop=101, side=1, feePct=0, leverage=1),
        dict(capital=100, riskPct=1, entry=100, stop=99, side=-1, feePct=0, leverage=1),
        dict(capital=100, riskPct=1, entry=100, stop=90, side=1, feePct=-1, leverage=1),
        dict(capital=100, riskPct=1, entry=100, stop=90, side=1, feePct=0, leverage=0.5),
    ]
    out = []
    for a in inputs:
        try:
            r = PS.calc(a["capital"], a["riskPct"], a["entry"], a["stop"], a["side"], a["feePct"], a["leverage"])
            exp = {"qty": r.qty, "limitedBy": r.limited_by, "positionValue": r.position_value, "lossIfStopped": r.loss_if_stopped, "lossPct": r.loss_pct,
                   "shareOfCapital": r.share_of_capital, "riskAmount": r.risk_amount, "stopDistancePct": r.stop_distance_pct, "perUnitLoss": r.per_unit_loss,
                   "targets": [list(t) for t in r.targets]}
        except PS.SizeError as e:
            exp = {"error": str(e)}
        out.append({"input": a, "expected": exp})
    return out


def main():
    data = {"indicators": indicator_cases(), "levels": level_cases(), "profile": profile_cases(), "walls": wall_cases(), "cost": cost_cases(),
            "header": header_cases(), "history": history_cases(), "size": size_cases()}

    def finite(x):
        if isinstance(x, dict):
            return {k: finite(v) for k, v in x.items()}
        if isinstance(x, (list, tuple)):
            return [finite(v) for v in x]
        if isinstance(x, (np.floating, float)):
            return float(x) if math.isfinite(x) else None
        if isinstance(x, np.integer):
            return int(x)
        if isinstance(x, np.bool_):
            return bool(x)
        return x

    OUT.write_text(json.dumps(finite(data), ensure_ascii=False, allow_nan=False), encoding="utf-8")
    print("wrote", OUT, OUT.stat().st_size, "bytes")
    print({k: len(v["cases"] if isinstance(v, dict) else v) for k, v in data.items()})
    print("walls:", [len(c["expected"]) for c in data["walls"]], "signals:", [len(c["expected"]) for c in data["history"]])


if __name__ == "__main__":
    main()
