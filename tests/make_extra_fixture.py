"""値動きの比べ（compare.js）・スキャンの並べ方（scan.js）・重要な予定（events.js）が chartapp と一致するかを調べる正解データを作る。

chartapp の compare_symbols.align / ranking、scanner.arrange / symbols_of、events.builtin の結果を tests/extra_fixture.json に書く（通信しない）。
使い方: <chartappの.venvのpython> tests/make_extra_fixture.py
"""
import json
import os
import sys
from pathlib import Path

import numpy as np
import pandas as pd

CHARTAPP = Path(os.environ.get("CHARTAPP_DIR", r"Z:\UlteraProjects\chartapp"))
sys.path.insert(0, str(CHARTAPP))
import compare_symbols as C  # noqa: E402
import events  # noqa: E402
import scanner  # noqa: E402

OUT = Path(__file__).resolve().parent / "extra_fixture.json"


def frame(times, closes):
    return pd.DataFrame(dict(time=pd.to_datetime(times, unit="s", utc=True), close=closes))


def compare_cases():
    rng = np.random.default_rng(3)
    t = np.arange(400) * 3600 + 1_700_000_000
    walk = lambda s: list(100 * np.exp(np.cumsum(rng.normal(0, 0.01, len(s)))))  # noqa: E731
    cases = []
    # ふつう: 3銘柄・時刻がそろっている
    cases.append(("aligned", {"a": (t, walk(t)), "b": (t, walk(t)), "c": (t, walk(t))}, 168))
    # 1銘柄だけ時刻が抜けている・上場して日が浅い銘柄（外れる）・足が1本だけ（外れる）・0や欠けた値
    tb = np.delete(t, [5, 50, 300])
    cl = walk(t)
    cl[10] = 0.0
    cl[11] = float("nan")
    cases.append(("gaps & new listing", {"a": (t, cl), "b": (tb, walk(tb)), "new": (t[-60:], walk(t[-60:])), "one": (t[-1:], [5.0])}, 180))
    # 共通の時刻が1本しかない（比べられない）
    cases.append(("no overlap", {"a": (t[:100], walk(t[:100])), "b": (t[99:199], walk(t[99:199]))}, 91))
    out = []
    for name, frames, bars in cases:
        fr = {k: frame(ts, cs) for k, (ts, cs) in frames.items()}
        times, ch, dropped = C.align(fr, bars)
        out.append(dict(name=name, bars=bars,
                        frames={k: [dict(time=int(a), close=(None if not np.isfinite(b) else float(b))) for a, b in zip(ts, cs)] for k, (ts, cs) in frames.items()},
                        times=[int(x) for x in times], changes={k: [float(x) for x in v] for k, v in ch.items()}, dropped=list(dropped),
                        ranking=[[s, a, b, c] for s, a, b, c in C.ranking(ch)]))
    return out


def scan_cases():
    rows = [dict(symbol="BTC/JPY", score=2, change=0.01), dict(symbol="ETH/JPY", score=2, change=0.03), dict(symbol="XRP/JPY", score=-1, change=-0.02),
            dict(symbol="ADA/JPY", score=0, change=0.0), dict(symbol="SOL/JPY", score=2, change=0.01), dict(symbol="DOGE/JPY", error="x"),
            dict(symbol="ASTR/JPY", score=-3, change=0.05), dict(symbol="APE/JPY", score=0, change=-0.02)]
    out = []
    for flt, _ in scanner.FILTERS:
        for sort, _ in scanner.SORTS:
            out.append(dict(flt=flt, sort=sort, order=[r["symbol"] for r in scanner.arrange(rows, flt, sort)]))
    syms = [("BTC/JPY", "BTC", "JPY"), ("DAI/JPY", "DAI", "JPY"), ("ETH/JPY", "ETH", "JPY"), ("USDC/JPY", "USDC", "JPY"), ("XRP/USDT", "XRP", "USDT"), ("ASTR/JPY", "ASTR", "JPY")]
    return dict(rows=rows, arranged=out, symbols_in=[s for s, _, _ in syms], symbols_out=scanner.symbols_of(syms))


def main():
    data = dict(compare=compare_cases(), scan=scan_cases(), events=[dict(id=e["id"], ts=e["ts"], name=e["name"]) for e in events.builtin()],
                eastern=[[d, h, m, events.eastern(d, h, m)] for d, h, m in (("2027-03-14", 8, 30), ("2027-03-13", 8, 30), ("2027-11-07", 14, 0),
                                                                          ("2027-11-06", 14, 0), ("2026-12-31", 23, 59), ("2028-03-12", 0, 0))])
    OUT.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
    print("wrote", OUT, OUT.stat().st_size, "bytes")
    for c in data["compare"]:
        print(" ", c["name"], len(c["times"]), "times; dropped", c["dropped"])


if __name__ == "__main__":
    main()
