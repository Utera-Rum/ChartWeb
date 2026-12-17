"""チャートの形の JS版（web/patterns.js）が chartapp の patterns.py と一致するかを調べるための正解データを作る。

足の終わりの位置を少しずつずらして patterns.find_all を呼び、結果を tests/patterns_fixture.json に書く（tests/parity.html が読む）。
ATR は chartapp と同じく、渡した足ぜんぶで計算した indicators.compute の atr を使う。
実際の足（bitbank）は、ここで一度だけ取って、足のデータごと fixture に入れる（テストは通信しない）。

使い方: <chartappの.venvのpython> tests/make_patterns_fixture.py   （通信しないときは --offline）
"""
import json
import os
import sys
from pathlib import Path

import numpy as np
import pandas as pd

CHARTAPP = Path(os.environ.get("CHARTAPP_DIR", r"Z:\UlteraProjects\chartapp"))
sys.path.insert(0, str(CHARTAPP))
import datafeed  # noqa: E402
import indicators  # noqa: E402
import patterns  # noqa: E402

OUT = Path(__file__).resolve().parent / "patterns_fixture.json"
REAL = [("BTC/JPY", "4h"), ("BTC/JPY", "1d"), ("XRP/JPY", "4h"), ("SOL/JPY", "4h"), ("ASTR/JPY", "4h"), ("ETH/JPY", "1h"), ("DOGE/JPY", "1d")]
STEP = 5          # 終わりの位置をずらす間隔（本）
SPAN = 400        # 最後のこれだけの範囲で、終わりの位置をずらす


def synthetic():
    out = []
    for seed in (4, 5, 6):
        r = np.random.default_rng(seed)
        n = 600
        c = 1_000 * np.exp(np.cumsum(r.normal(0, 0.012, n)))
        o = np.concatenate([[c[0]], c[:-1]])
        h = np.maximum(o, c) * (1 + np.abs(r.normal(0, 0.005, n)))
        l = np.minimum(o, c) * (1 - np.abs(r.normal(0, 0.005, n)))
        out.append((f"random walk {seed}", pd.DataFrame(dict(time=pd.date_range("2022-01-01", periods=n, freq="4h", tz="UTC"), open=o, high=h, low=l,
                                                             close=c, volume=np.abs(r.normal(100, 30, n))))))
    return out


def real():
    out = []
    for sym, tf in REAL:
        try:
            out.append((f"bitbank {sym} {tf}", datafeed.CcxtFeed("bitbank", sym, tf).history(600)))
        except Exception as e:  # noqa: BLE001
            print("skip", sym, tf, e)
    return out


def clean(r):
    o = {}
    for k, v in r.items():
        if k in ("key", "name", "lean", "family", "last"):
            continue
        if k == "lines":
            v = [{kk: (float(x) if kk != "role" else x) for kk, x in ln.items()} for ln in v]
        elif k == "points":
            v = [[int(p[0]), float(p[1]), p[2]] for p in v]
        elif isinstance(v, (np.floating, float)):
            v = float(v)
        elif isinstance(v, (np.integer, int)) and not isinstance(v, bool):
            v = int(v)
        o[k] = v
    return o


def main():
    cases = []
    total = 0
    for name, df in synthetic() + ([] if "--offline" in sys.argv else real()):
        df = df.reset_index(drop=True)
        n = len(df)
        ends = []
        for end in range(max(130, n - SPAN), n + 1, STEP):
            d = indicators.compute(df.iloc[:end].reset_index(drop=True))
            res = [clean(r) for r in patterns.find_all(d)]
            total += len(res)
            ends.append(dict(end=end, found=res))
        cases.append(dict(name=name, candles=[dict(time=int(t.timestamp()), open=float(o), high=float(h), low=float(l), close=float(c), volume=float(v))
                                              for t, o, h, l, c, v in zip(df["time"], df["open"], df["high"], df["low"], df["close"], df["volume"])],
                          ends=ends))
        kinds = {}
        for e in ends:
            for r in e["found"]:
                kinds[r["kind"]] = kinds.get(r["kind"], 0) + 1
        print(" ", name, n, "bars", kinds)
    OUT.write_text(json.dumps({"cases": cases}, ensure_ascii=False), encoding="utf-8")
    print("wrote", OUT, OUT.stat().st_size, "bytes;", len(cases), "cases;", total, "patterns")


if __name__ == "__main__":
    main()
