# Elis year test 2025

Out-of-sample year 2025 (170 sessions, formulas found on 2024-2025, never on 2025). Stop 0.4 x daily range, out after 30 min, costs included; $3,000 at 1% risk, max 3 trades/day:
- midday, stock strong against the market -> go with the stock: 128 trades, 42% wins, avg -0.06R, total -8.1R -> $3,000 became $2,734 (-8.9%, max drawdown 10.4%)
- midday, against the market, S&P flat at the open -> go with the stock: 81 trades, 41% wins, avg -0.14R, total -11R -> $3,000 became $2,607 (-13.1%, max drawdown 15.5%)
- midday, against the market, normal volume -> go with the stock: 80 trades, 35% wins, avg -0.18R, total -14.3R -> $3,000 became $2,680 (-10.7%, max drawdown 13.2%)
- afternoon, far from VWAP in the move direction -> go with the stock: 287 trades, 50% wins, avg 0.06R, total 17.8R -> $3,000 became $3,504 (+16.8%, max drawdown 12.3%)
- strong move alone (control) -> go with the stock: 2399 trades, 44% wins, avg -0.07R, total -161.7R -> $3,000 became $2,054 (-31.5%, max drawdown 32.9%)

```json
{
 "year": "2025",
 "sessions": 170,
 "results": {
  "midday, stock strong against the market -> go with the stock": {
   "trades": 128,
   "winPct": 42,
   "avgR": -0.06,
   "totalR": -8.1,
   "money3k": {
    "start": 3000,
    "end": 2734,
    "returnPct": -8.9,
    "maxDrawdownPct": 10.4
   }
  },
  "midday, against the market, S&P flat at the open -> go with the stock": {
   "trades": 81,
   "winPct": 41,
   "avgR": -0.14,
   "totalR": -11,
   "money3k": {
    "start": 3000,
    "end": 2607,
    "returnPct": -13.1,
    "maxDrawdownPct": 15.5
   }
  },
  "midday, against the market, normal volume -> go with the stock": {
   "trades": 80,
   "winPct": 35,
   "avgR": -0.18,
   "totalR": -14.3,
   "money3k": {
    "start": 3000,
    "end": 2680,
    "returnPct": -10.7,
    "maxDrawdownPct": 13.2
   }
  },
  "afternoon, far from VWAP in the move direction -> go with the stock": {
   "trades": 287,
   "winPct": 50,
   "avgR": 0.06,
   "totalR": 17.8,
   "money3k": {
    "start": 3000,
    "end": 3504,
    "returnPct": 16.8,
    "maxDrawdownPct": 12.3
   }
  },
  "strong move alone (control) -> go with the stock": {
   "trades": 2399,
   "winPct": 44,
   "avgR": -0.07,
   "totalR": -161.7,
   "money3k": {
    "start": 3000,
    "end": 2054,
    "returnPct": -31.5,
    "maxDrawdownPct": 32.9
   }
  }
 },
 "trades": 2975,
 "why": {
  "n": 2399,
  "overall": -0.07,
  "findings": [
   {
    "dim": "S&P gap at the open",
    "value": "S&P gapped down hard",
    "n": 249,
    "avgR": 0.08,
    "winPct": 51,
    "z": 2.43,
    "better": true
   },
   {
    "dim": "stock volatility",
    "value": "jumpy stock",
    "n": 349,
    "avgR": -0.19,
    "winPct": 37,
    "z": -2.39,
    "better": false
   },
   {
    "dim": "size of the 30-min move",
    "value": "1.2x+ range",
    "n": 301,
    "avgR": -0.18,
    "winPct": 36,
    "z": -2.04,
    "better": false
   }
  ],
  "tables": {
   "market trend": {
    "market downtrend": {
     "n": 339,
     "avgR": -0.1,
     "winPct": 43
    },
    "market uptrend": {
     "n": 2060,
     "avgR": -0.06,
     "winPct": 44
    }
   },
   "market volatility": {
    "normal market (12-18%)": {
     "n": 846,
     "avgR": -0.03,
     "winPct": 47
    },
    "calm market (<12%)": {
     "n": 1215,
     "avgR": -0.1,
     "winPct": 41
    },
    "nervous market (18-28%)": {
     "n": 177,
     "avgR": -0.03,
     "winPct": 41
    },
    "panicky market (28%+)": {
     "n": 161,
     "avgR": -0.09,
     "winPct": 48
    }
   },
   "S&P gap at the open": {
    "S&P gapped up": {
     "n": 617,
     "avgR": -0.12,
     "winPct": 41
    },
    "S&P flat": {
     "n": 1108,
     "avgR": -0.04,
     "winPct": 44
    },
    "S&P gapped down hard": {
     "n": 249,
     "avgR": 0.08,
     "winPct": 51
    },
    "S&P gapped down": {
     "n": 231,
     "avgR": -0.14,
     "winPct": 42
    },
    "S&P gapped up hard": {
     "n": 194,
     "avgR": -0.12,
     "winPct": 43
    }
   },
   "time of day": {
    "first hour": {
     "n": 1860,
     "avgR": -0.06,
     "winPct": 43
    },
    "11:30-1:00": {
     "n": 107,
     "avgR": -0.07,
     "winPct": 46
    },
    "10:30-11:30": {
     "n": 366,
     "avgR": -0.06,
     "winPct": 48
    },
    "last 90 min": {
     "n": 21,
     "avgR": -0.22,
     "winPct": 33
    },
    "1:00-2:30": {
     "n": 45,
     "avgR": -0.32,
     "winPct": 36
    }
   },
   "side": {
    "long": {
     "n": 1238,
     "avgR": -0.06,
     "winPct": 45
    },
    "short": {
     "n": 1161,
     "avgR": -0.07,
     "winPct": 42
    }
   },
   "moving against the market": {
    "no": {
     "n": 2052,
     "avgR": -0.07,
     "winPct": 44
    },
    "yes": {
     "n": 347,
     "avgR": -0.07,
     "winPct": 43
    }
   },
   "volume on the signal candle": {
    "fading": {
     "n": 1037,
     "avgR": -0.07,
     "winPct": 44
    },
    "surging": {
     "n": 70,
     "avgR": -0.14,
     "winPct": 50
    },
    "normal": {
     "n": 1031,
     "avgR": -0.04,
     "winPct": 44
    },
    "rising": {
     "n": 261,
     "avgR": -0.15,
     "winPct": 39
    }
   },
   "price vs VWAP": {
    "with the move": {
     "n": 1216,
     "avgR": -0.03,
     "winPct": 46
    },
    "with the move, far": {
     "n": 1153,
     "avgR": -0.11,
     "winPct": 41
    },
    "against the move": {
     "n": 29,
     "avgR": 0.13,
     "winPct": 45
    },
    "against the move, far": {
     "n": 1,
     "avgR": -1.05,
     "winPct": 0
    }
   },
   "size of the 30-min move": {
    "0.8-1.2x range": {
     "n": 680,
     "avgR": -0.03,
     "winPct": 45
    },
    "1.2x+ range": {
     "n": 301,
     "avgR": -0.18,
     "winPct": 36
    },
    "0.6-0.8x range": {
     "n": 1418,
     "avgR": -0.06,
     "winPct": 44
    }
   },
   "stock opening gap": {
    "gap up 4%+": {
     "n": 748,
     "avgR": -0.11,
     "winPct": 42
    },
    "no gap": {
     "n": 378,
     "avgR": -0.03,
     "winPct": 46
    },
    "gap up 1-4%": {
     "n": 423,
     "avgR": -0.08,
     "winPct": 44
    },
    "gap down 1-4%": {
     "n": 309,
     "avgR": 0.01,
     "winPct": 48
    },
    "gap down 4%+": {
     "n": 541,
     "avgR": -0.08,
     "winPct": 41
    }
   },
   "opening volume surge": {
    "4-8x": {
     "n": 1102,
     "avgR": -0.06,
     "winPct": 45
    },
    "2-4x": {
     "n": 472,
     "avgR": -0.04,
     "winPct": 46
    },
    "8x+": {
     "n": 822,
     "avgR": -0.09,
     "winPct": 40
    },
    "1-2x normal": {
     "n": 3,
     "avgR": 0.01,
     "winPct": 67
    }
   },
   "stock volatility": {
    "jumpy stock": {
     "n": 349,
     "avgR": -0.19,
     "winPct": 37
    },
    "normal stock": {
     "n": 998,
     "avgR": -0.05,
     "winPct": 45
    },
    "calm stock": {
     "n": 984,
     "avgR": -0.04,
     "winPct": 45
    },
    "very jumpy stock": {
     "n": 68,
     "avgR": -0.19,
     "winPct": 35
    }
   },
   "news in the last hour": {
    "none": {
     "n": 2399,
     "avgR": -0.07,
     "winPct": 44
    }
   },
   "type of last-hour news": {
    "none": {
     "n": 2399,
     "avgR": -0.07,
     "winPct": 44
    }
   },
   "overnight news": {
    "none": {
     "n": 2399,
     "avgR": -0.07,
     "winPct": 44
    }
   },
   "type of overnight news": {
    "none": {
     "n": 2399,
     "avgR": -0.07,
     "winPct": 44
    }
   },
   "sector": {
    "sector with the move": {
     "n": 1213,
     "avgR": -0.07,
     "winPct": 43
    },
    "sector flat": {
     "n": 620,
     "avgR": -0.08,
     "winPct": 44
    },
    "sector against the move": {
     "n": 443,
     "avgR": -0.04,
     "winPct": 46
    },
    "no sector": {
     "n": 123,
     "avgR": -0.08,
     "winPct": 37
    }
   },
   "candle read": {
    "candle-none": {
     "n": 620,
     "avgR": -0.04,
     "winPct": 46
    },
    "candle-with": {
     "n": 1172,
     "avgR": -0.1,
     "winPct": 42
    },
    "candle-against": {
     "n": 286,
     "avgR": -0.04,
     "winPct": 44
    },
    "candle-mild": {
     "n": 321,
     "avgR": -0.01,
     "winPct": 44
    }
   },
   "chart structure": {
    "range": {
     "n": 900,
     "avgR": -0.09,
     "winPct": 43
    },
    "trend-with": {
     "n": 1391,
     "avgR": -0.05,
     "winPct": 44
    },
    "trend-against": {
     "n": 108,
     "avgR": -0.06,
     "winPct": 42
    }
   },
   "latest candle pattern": {
    "none": {
     "n": 412,
     "avgR": -0.05,
     "winPct": 46
    },
    "bullish engulfing": {
     "n": 73,
     "avgR": -0.13,
     "winPct": 38
    },
    "three black crows": {
     "n": 434,
     "avgR": -0.06,
     "winPct": 41
    },
    "three white soldiers": {
     "n": 509,
     "avgR": -0.09,
     "winPct": 45
    },
    "outside bar": {
     "n": 131,
     "avgR": -0.07,
     "winPct": 44
    },
    "bearish engulfing": {
     "n": 62,
     "avgR": 0.08,
     "winPct": 55
    },
    "strong bull candle": {
     "n": 79,
     "avgR": -0.2,
     "winPct": 39
    },
    "bearish marubozu": {
     "n": 17,
     "avgR": -0.24,
     "winPct": 35
    },
    "gravestone doji": {
     "n": 37,
     "avgR": -0.02,
     "winPct": 43
    },
    "bullish harami": {
     "n": 20,
     "avgR": -0.3,
     "winPct": 30
    },
    "hammer": {
     "n": 25,
     "avgR": 0.24,
     "winPct": 52
    },
    "strong bear candle": {
     "n": 79,
     "avgR": -0.06,
     "winPct": 37
    },
    "dragonfly doji": {
     "n": 26,
     "avgR": -0.18,
     "winPct": 50
    },
    "bearish harami": {
     "n": 21,
     "avgR": 0.18,
     "winPct": 67
    },
    "spinning top": {
     "n": 69,
     "avgR": 0.01,
     "winPct": 46
    },
    "tweezer top": {
     "n": 50,
     "avgR": -0.15,
     "winPct": 44
    },
    "inside bar": {
     "n": 167,
     "avgR": 0,
     "winPct": 45
    },
    "tweezer bottom": {
     "n": 40,
     "avgR": -0.15,
     "winPct": 38
    },
    "dark cloud cover": {
     "n": 13,
     "avgR": -0.59,
     "winPct": 8
    },
    "morning star": {
     "n": 18,
     "avgR": -0.46,
     "winPct": 28
    },
    "bull flag": {
     "n": 12,
     "avgR": -0.02,
     "winPct": 33
    },
    "bullish marubozu": {
     "n": 12,
     "avgR": -0.45,
     "winPct": 17
    },
    "evening star": {
     "n": 12,
     "avgR": 0.41,
     "winPct": 50
    },
    "hanging man": {
     "n": 15,
     "avgR": 0.01,
     "winPct": 53
    },
    "doji": {
     "n": 22,
     "avgR": 0.27,
     "winPct": 64
    },
    "shooting star": {
     "n": 16,
     "avgR": -0.22,
     "winPct": 38
    },
    "piercing line": {
     "n": 9,
     "avgR": -0.23,
     "winPct": 44
    },
    "inverted hammer": {
     "n": 11,
     "avgR": -0.26,
     "winPct": 27
    },
    "bear flag": {
     "n": 8,
     "avgR": 0.11,
     "winPct": 63
    }
   },
   "month": {
    "2025-01": {
     "n": 139,
     "avgR": -0.05,
     "winPct": 45
    },
    "2025-02": {
     "n": 273,
     "avgR": -0.11,
     "winPct": 42
    },
    "2025-03": {
     "n": 36,
     "avgR": -0.15,
     "winPct": 36
    },
    "2025-04": {
     "n": 137,
     "avgR": 0.03,
     "winPct": 47
    },
    "2025-05": {
     "n": 306,
     "avgR": -0.09,
     "winPct": 44
    },
    "2025-06": {
     "n": 242,
     "avgR": 0.01,
     "winPct": 46
    },
    "2025-07": {
     "n": 360,
     "avgR": -0.02,
     "winPct": 42
    },
    "2025-08": {
     "n": 186,
     "avgR": -0.2,
     "winPct": 37
    },
    "2025-09": {
     "n": 296,
     "avgR": -0.1,
     "winPct": 44
    },
    "2025-10": {
     "n": 229,
     "avgR": 0.01,
     "winPct": 49
    },
    "2025-11": {
     "n": 106,
     "avgR": -0.14,
     "winPct": 42
    },
    "2025-12": {
     "n": 89,
     "avgR": -0.18,
     "winPct": 40
    }
   }
  },
  "text": "Overall -0.07R avg over 2399 trades.\nMade money when:\n  + S&P gap at the open = S&P gapped down hard: +0.08R avg, 51% wins, 249 trades\nLost most when:\n  - stock volatility = jumpy stock: -0.19R avg, 37% wins, 349 trades\n  - size of the 30-min move = 1.2x+ range: -0.18R avg, 36% wins, 301 trades"
 },
 "whyFormula": {
  "n": 128,
  "overall": -0.06,
  "findings": [
   {
    "dim": "volume on the signal candle",
    "value": "fading",
    "n": 41,
    "avgR": 0.22,
    "winPct": 61,
    "z": 2.12,
    "better": true
   },
   {
    "dim": "latest candle pattern",
    "value": "inside bar",
    "n": 18,
    "avgR": 0.36,
    "winPct": 61,
    "z": 2.1,
    "better": true
   }
  ],
  "tables": {
   "market trend": {
    "market downtrend": {
     "n": 26,
     "avgR": -0.07,
     "winPct": 38
    },
    "market uptrend": {
     "n": 102,
     "avgR": -0.06,
     "winPct": 43
    }
   },
   "market volatility": {
    "normal market (12-18%)": {
     "n": 54,
     "avgR": -0.04,
     "winPct": 43
    },
    "calm market (<12%)": {
     "n": 59,
     "avgR": -0.15,
     "winPct": 39
    },
    "nervous market (18-28%)": {
     "n": 9,
     "avgR": 0.16,
     "winPct": 44
    },
    "panicky market (28%+)": {
     "n": 6,
     "avgR": 0.2,
     "winPct": 67
    }
   },
   "S&P gap at the open": {
    "S&P gapped up": {
     "n": 31,
     "avgR": -0.18,
     "winPct": 39
    },
    "S&P gapped down hard": {
     "n": 18,
     "avgR": 0.2,
     "winPct": 67
    },
    "S&P flat": {
     "n": 49,
     "avgR": -0.11,
     "winPct": 43
    },
    "S&P gapped down": {
     "n": 17,
     "avgR": -0.03,
     "winPct": 29
    },
    "S&P gapped up hard": {
     "n": 13,
     "avgR": -0.04,
     "winPct": 31
    }
   },
   "time of day": {
    "11:30-1:00": {
     "n": 61,
     "avgR": -0.12,
     "winPct": 39
    },
    "10:30-11:30": {
     "n": 67,
     "avgR": -0.01,
     "winPct": 45
    }
   },
   "side": {
    "short": {
     "n": 69,
     "avgR": -0.09,
     "winPct": 42
    },
    "long": {
     "n": 59,
     "avgR": -0.03,
     "winPct": 42
    }
   },
   "moving against the market": {
    "yes": {
     "n": 128,
     "avgR": -0.06,
     "winPct": 42
    }
   },
   "volume on the signal candle": {
    "surging": {
     "n": 4,
     "avgR": -0.73,
     "winPct": 25
    },
    "normal": {
     "n": 68,
     "avgR": -0.2,
     "winPct": 32
    },
    "fading": {
     "n": 41,
     "avgR": 0.22,
     "winPct": 61
    },
    "rising": {
     "n": 15,
     "avgR": -0.05,
     "winPct": 40
    }
   },
   "price vs VWAP": {
    "with the move, far": {
     "n": 65,
     "avgR": -0.19,
     "winPct": 40
    },
    "against the move": {
     "n": 19,
     "avgR": 0.03,
     "winPct": 37
    },
    "with the move": {
     "n": 42,
     "avgR": 0.12,
     "winPct": 50
    },
    "against the move, far": {
     "n": 2,
     "avgR": -0.76,
     "winPct": 0
    }
   },
   "size of the 30-min move": {
    "0.6-0.8x range": {
     "n": 95,
     "avgR": 0.01,
     "winPct": 45
    },
    "1.2x+ range": {
     "n": 4,
     "avgR": -0.35,
     "winPct": 25
    },
    "0.8-1.2x range": {
     "n": 29,
     "avgR": -0.28,
     "winPct": 34
    }
   },
   "stock opening gap": {
    "gap up 1-4%": {
     "n": 15,
     "avgR": -0.01,
     "winPct": 47
    },
    "gap down 4%+": {
     "n": 45,
     "avgR": -0.01,
     "winPct": 44
    },
    "gap up 4%+": {
     "n": 45,
     "avgR": -0.16,
     "winPct": 33
    },
    "no gap": {
     "n": 13,
     "avgR": 0.18,
     "winPct": 62
    },
    "gap down 1-4%": {
     "n": 10,
     "avgR": -0.28,
     "winPct": 40
    }
   },
   "opening volume surge": {
    "4-8x": {
     "n": 47,
     "avgR": 0.14,
     "winPct": 55
    },
    "2-4x": {
     "n": 12,
     "avgR": -0.23,
     "winPct": 33
    },
    "8x+": {
     "n": 69,
     "avgR": -0.18,
     "winPct": 35
    }
   },
   "stock volatility": {
    "jumpy stock": {
     "n": 16,
     "avgR": -0.26,
     "winPct": 38
    },
    "calm stock": {
     "n": 60,
     "avgR": 0.04,
     "winPct": 47
    },
    "normal stock": {
     "n": 48,
     "avgR": -0.13,
     "winPct": 38
    },
    "very jumpy stock": {
     "n": 4,
     "avgR": -0.01,
     "winPct": 50
    }
   },
   "news in the last hour": {
    "none": {
     "n": 128,
     "avgR": -0.06,
     "winPct": 42
    }
   },
   "type of last-hour news": {
    "none": {
     "n": 128,
     "avgR": -0.06,
     "winPct": 42
    }
   },
   "overnight news": {
    "none": {
     "n": 128,
     "avgR": -0.06,
     "winPct": 42
    }
   },
   "type of overnight news": {
    "none": {
     "n": 128,
     "avgR": -0.06,
     "winPct": 42
    }
   },
   "sector": {
    "sector against the move": {
     "n": 64,
     "avgR": -0.06,
     "winPct": 45
    },
    "no sector": {
     "n": 13,
     "avgR": -0.07,
     "winPct": 54
    },
    "sector with the move": {
     "n": 19,
     "avgR": -0.13,
     "winPct": 32
    },
    "sector flat": {
     "n": 32,
     "avgR": -0.03,
     "winPct": 38
    }
   },
   "candle read": {
    "candle-with": {
     "n": 74,
     "avgR": -0.22,
     "winPct": 32
    },
    "candle-none": {
     "n": 26,
     "avgR": 0.24,
     "winPct": 58
    },
    "candle-mild": {
     "n": 20,
     "avgR": 0.05,
     "winPct": 55
    },
    "candle-against": {
     "n": 8,
     "avgR": 0.09,
     "winPct": 50
    }
   },
   "chart structure": {
    "trend-with": {
     "n": 74,
     "avgR": -0.19,
     "winPct": 35
    },
    "range": {
     "n": 52,
     "avgR": 0.09,
     "winPct": 50
    },
    "trend-against": {
     "n": 2,
     "avgR": 0.42,
     "winPct": 100
    }
   },
   "latest candle pattern": {
    "bearish marubozu": {
     "n": 3,
     "avgR": 0.25,
     "winPct": 67
    },
    "three white soldiers": {
     "n": 20,
     "avgR": -0.22,
     "winPct": 30
    },
    "evening star": {
     "n": 2,
     "avgR": 0.76,
     "winPct": 50
    },
    "three black crows": {
     "n": 33,
     "avgR": -0.36,
     "winPct": 27
    },
    "inside bar": {
     "n": 18,
     "avgR": 0.36,
     "winPct": 61
    },
    "strong bear candle": {
     "n": 4,
     "avgR": -0.45,
     "winPct": 25
    },
    "bull flag": {
     "n": 1,
     "avgR": -0.06,
     "winPct": 0
    },
    "none": {
     "n": 10,
     "avgR": 0.27,
     "winPct": 70
    },
    "bear flag": {
     "n": 3,
     "avgR": -0.37,
     "winPct": 33
    },
    "bullish engulfing": {
     "n": 3,
     "avgR": -0.42,
     "winPct": 33
    },
    "bullish marubozu": {
     "n": 1,
     "avgR": -0.36,
     "winPct": 0
    },
    "bearish harami": {
     "n": 1,
     "avgR": 1.13,
     "winPct": 100
    },
    "inverted hammer": {
     "n": 1,
     "avgR": 1.12,
     "winPct": 100
    },
    "outside bar": {
     "n": 9,
     "avgR": 0.16,
     "winPct": 56
    },
    "strong bull candle": {
     "n": 6,
     "avgR": -0.11,
     "winPct": 50
    },
    "bearish engulfing": {
     "n": 4,
     "avgR": -0.58,
     "winPct": 0
    },
    "bullish harami": {
     "n": 1,
     "avgR": 0.34,
     "winPct": 100
    },
    "spinning top": {
     "n": 3,
     "avgR": 0.78,
     "winPct": 100
    },
    "dragonfly doji": {
     "n": 2,
     "avgR": -1.05,
     "winPct": 0
    },
    "morning star": {
     "n": 1,
     "avgR": -0.03,
     "winPct": 0
    },
    "piercing line": {
     "n": 1,
     "avgR": 0.43,
     "winPct": 100
    },
    "hammer": {
     "n": 1,
     "avgR": -0.07,
     "winPct": 0
    }
   },
   "month": {
    "2025-01": {
     "n": 9,
     "avgR": -0.27,
     "winPct": 33
    },
    "2025-02": {
     "n": 14,
     "avgR": -0.17,
     "winPct": 43
    },
    "2025-03": {
     "n": 2,
     "avgR": 0.14,
     "winPct": 50
    },
    "2025-04": {
     "n": 10,
     "avgR": 0.31,
     "winPct": 60
    },
    "2025-05": {
     "n": 10,
     "avgR": 0.07,
     "winPct": 50
    },
    "2025-06": {
     "n": 10,
     "avgR": -0.17,
     "winPct": 30
    },
    "2025-07": {
     "n": 18,
     "avgR": -0.15,
     "winPct": 44
    },
    "2025-08": {
     "n": 21,
     "avgR": 0.06,
     "winPct": 43
    },
    "2025-09": {
     "n": 6,
     "avgR": -0.6,
     "winPct": 33
    },
    "2025-10": {
     "n": 14,
     "avgR": -0.15,
     "winPct": 29
    },
    "2025-11": {
     "n": 11,
     "avgR": 0.18,
     "winPct": 55
    },
    "2025-12": {
     "n": 3,
     "avgR": -0.19,
     "winPct": 33
    }
   }
  },
  "text": "Overall -0.06R avg over 128 trades.\nMade money when:\n  + volume on the signal candle = fading: +0.22R avg, 61% wins, 41 trades\n  + latest candle pattern = inside bar: +0.36R avg, 61% wins, 18 trades\nNo group stood out as worse than the rest."
 },
 "sample": [
  {
   "date": "2025-12-29",
   "sym": "AAAU",
   "formula": "strong move alone (control) -> go with the stock",
   "R": 0.5879247731813715,
   "minute": 35,
   "dir": "short",
   "entry": 42.85,
   "stopDist": 0.22714276994977678,
   "marketAgainst": false,
   "volRatio": 1.2777099377166876,
   "vwapWith": true,
   "vwapFar": false,
   "moveATR": 0.686616615772023,
   "newsHour": "none",
   "newsHourCat": "none",
   "newsNight": "none",
   "newsNightCat": "none",
   "sectorMove": "sector with the move",
   "candle": "candle-with",
   "structure": "trend-with",
   "pattern": "three black crows",
   "rvol": 4.444061883119864,
   "gap": -3.085870266175772,
   "atrPct": 1.269805253519431,
   "spyGap": -0.39982001830409786,
   "spyTrend": "market uptrend",
   "spyVol": 8.210193342259982
  },
  {
   "date": "2025-12-29",
   "sym": "SLV",
   "formula": "strong move alone (control) -> go with the stock",
   "R": -0.03381123648795465,
   "minute": 55,
   "dir": "short",
   "entry": 64.5,
   "stopDist": 0.9265686035156251,
   "marketAgainst": false,
   "volRatio": 2.018329727347313,
   "vwapWith": true,
   "vwapFar": false,
   "moveATR": 0.6428881765903194,
   "newsHour": "none",
   "newsHourCat": "none",
   "newsNight": "none",
   "newsNightCat": "none",
   "sectorMove": "sector with the move",
   "candle": "candle-mild",
   "structure": "trend-with",
   "pattern": "strong bear candle",
   "rvol": 4.320828629513355,
   "gap": -7.681387142303764,
   "atrPct": 3.2570604883734875,
   "spyGap": -0.39982001830409786,
   "spyTrend": "market uptrend",
   "spyVol": 8.210193342259982
  },
  {
   "date": "2025-12-29",
   "sym": "UGL",
   "formula": "strong move alone (control) -> go with the stock",
   "R": 0.5468766476908846,
   "minute": 35,
   "dir": "short",
   "entry": 56.4055,
   "stopDist": 0.6291082109723773,
   "marketAgainst": false,
   "volRatio": 0.9512863494117713,
   "vwapWith": true,
   "vwapFar": false,
   "moveATR": 0.7022639226360317,
   "newsHour": "none",
   "newsHourCat": "none",
   "newsNight": "none",
   "newsNightCat": "none",
   "sectorMove": "sector with the move",
   "candle": "candle-with",
   "structure": "trend-with",
   "pattern": "three black crows",
   "rvol": 4.194128651366099,
   "gap": -6.645106831879344,
   "atrPct": 2.542878845969596,
   "spyGap": -0.39982001830409786,
   "spyTrend": "market uptrend",
   "spyVol": 8.210193342259982
  },
  {
   "date": "2025-12-29",
   "sym": "SIVR",
   "formula": "strong move alone (control) -> go with the stock",
   "R": -0.044838793294309495,
   "minute": 55,
   "dir": "short",
   "entry": 67.7,
   "stopDist": 0.9687656947544643,
   "marketAgainst": false,
   "volRatio": 3.4315701779386534,
   "vwapWith": true,
   "vwapFar": false,
   "moveATR": 0.6441185968689314,
   "newsHour": "none",
   "newsHourCat": "none",
   "newsNight": "none",
   "newsNightCat": "none",
   "sectorMove": "sector with the move",
   "candle": "candle-mild",
   "structure": "trend-with",
   "pattern": "strong bear candle",
   "rvol": 4.132814240459902,
   "gap": -7.634614763623682,
   "atrPct": 3.243924615711349,
   "spyGap": -0.39982001830409786,
   "spyTrend": "market uptrend",
   "spyVol": 8.210193342259982
  },
  {
   "date": "2025-12-29",
   "sym": "IAUM",
   "formula": "strong move alone (control) -> go with the stock",
   "R": 0.5544527432482312,
   "minute": 35,
   "dir": "short",
   "entry": 43.27,
   "stopDist": 0.23161446707589284,
   "marketAgainst": false,
   "volRatio": 1.2020639345234565,
   "vwapWith": true,
   "vwapFar": false,
   "moveATR": 0.6735330567623008,
   "newsHour": "none",
   "newsHourCat": "none",
   "newsNight": "none",
   "newsNightCat": "none",
   "sectorMove": "sector with the move",
   "candle": "candle-with",
   "structure": "trend-with",
   "pattern": "three black crows",
   "rvol": 4.116330059909826,
   "gap": -3.120850587985169,
   "atrPct": 1.281620548425269,
   "spyGap": -0.39982001830409786,
   "spyTrend": "market uptrend",
   "spyVol": 8.210193342259982
  },
  {
   "date": "2025-12-29",
   "sym": "IAU",
   "formula": "strong move alone (control) -> go with the stock",
   "R": 0.5189052562028075,
   "minute": 35,
   "dir": "short",
   "entry": 81.74,
   "stopDist": 0.4394404820033482,
   "marketAgainst": false,
   "volRatio": 1.3770261192039135,
   "vwapWith": true,
   "vwapFar": false,
   "moveATR": 0.6917887915426185,
   "newsHour": "none",
   "newsHourCat": "none",
   "newsNight": "none",
   "newsNightCat": "none",
   "sectorMove": "sector with the move",
   "candle": "candle-with",
   "structure": "trend-with",
   "pattern": "three black crows",
   "rvol": 3.6059065458111976,
   "gap": -3.1169398313057983,
   "atrPct": 1.2873227702736563,
   "spyGap": -0.39982001830409786,
   "spyTrend": "market uptrend",
   "spyVol": 8.210193342259982
  },
  {
   "date": "2025-12-29",
   "sym": "PAAS",
   "formula": "strong move alone (control) -> go with the stock",
   "R": -0.40455206005254396,
   "minute": 100,
   "dir": "long",
   "entry": 52.885,
   "stopDist": 0.9448541913713728,
   "marketAgainst": false,
   "volRatio": 1.5317547043078126,
   "vwapWith": true,
   "vwapFar": false,
   "moveATR": 0.6498357160366,
   "newsHour": "none",
   "newsHourCat": "none",
   "newsNight": "none",
   "newsNightCat": "none",
   "sectorMove": "sector with the move",
   "candle": "candle-with",
   "structure": "trend-with",
   "pattern": "three white soldiers",
   "rvol": 3.5321608100923196,
   "gap": -5.217547249492361,
   "atrPct": 4.264552273798868,
   "spyGap": -0.39982001830409786,
   "spyTrend": "market uptrend",
   "spyVol": 8.210193342259982
  },
  {
   "date": "2025-12-29",
   "sym": "HBM",
   "formula": "strong move alone (control) -> go with the stock",
   "R": 0.8217131197288547,
   "minute": 35,
   "dir": "short",
   "entry": 19.42,
   "stopDist": 0.25249132428850446,
   "marketAgainst": false,
   "volRatio": 0.5677549629267603,
   "vwapWith": true,
   "vwapFar": false,
   "moveATR": 0.6020008823206917,
   "newsHour": "none",
   "newsHourCat": "none",
   "newsNight": "none",
   "newsNightCat": "none",
   "sectorMove": "sector with the move",
   "candle": "candle-none",
   "structure": "trend-with",
   "pattern": "none",
   "rvol": 3.3491068221385882,
   "gap": -4.302667373385571,
   "atrPct": 3.121801840538938,
   "spyGap": -0.39982001830409786,
   "spyTrend": "market uptrend",
   "spyVol": 8.210193342259982
  },
  {
   "date": "2025-12-29",
   "sym": "GLDM",
   "formula": "strong move alone (control) -> go with the stock",
   "R": 0.5295349871270555,
   "minute": 35,
   "dir": "short",
   "entry": 85.915,
   "stopDist": 0.45847102573939735,
   "marketAgainst": false,
   "volRatio": 1.5932936011686814,
   "vwapWith": true,
   "vwapFar": false,
   "moveATR": 0.6848851560326988,
   "newsHour": "none",
   "newsHourCat": "none",
   "newsNight": "none",
   "newsNightCat": "none",
   "sectorMove": "sector with the move",
   "candle": "candle-with",
   "structure": "trend-with",
   "pattern": "three black crows",
   "rvol": 3.2291302027441913,
   "gap": -3.132314249414603,
   "atrPct": 1.2776475042310842,
   "spyGap": -0.39982001830409786,
   "spyTrend": "market uptrend",
   "spyVol": 8.210193342259982
  },
  {
   "date": "2025-12-29",
   "sym": "GLD",
   "formula": "strong move alone (control) -> go with the stock",
   "R": 0.5310426666055715,
   "minute": 35,
   "dir": "short",
   "entry": 399.16,
   "stopDist": 2.1685154506138393,
   "marketAgainst": false,
   "volRatio": 1.4587363317039452,
   "vwapWith": true,
   "vwapFar": false,
   "moveATR": 0.6769608210928073,
   "newsHour": "none",
   "newsHourCat": "none",
   "newsNight": "none",
   "newsNightCat": "none",
   "sectorMove": "sector with the move",
   "candle": "candle-with",
   "structure": "trend-with",
   "pattern": "three black crows",
   "rvol": 3.080144789637954,
   "gap": -3.1338461727731137,
   "atrPct": 1.3008803459168055,
   "spyGap": -0.39982001830409786,
   "spyTrend": "market uptrend",
   "spyVol": 8.210193342259982
  },
  {
   "date": "2025-12-29",
   "sym": "SBSW",
   "formula": "strong move alone (control) -> go with the stock",
   "R": -0.6059478473932328,
   "minute": 100,
   "dir": "long",
   "entry": 14.525,
   "stopDist": 0.24282853262765067,
   "marketAgainst": false,
   "volRatio": 0.566621803499327,
   "vwapWith": true,
   "vwapFar": false,
   "moveATR": 0.6012473016252753,
   "newsHour": "none",
   "newsHourCat": "none",
   "newsNight": "none",
   "newsNightCat": "none",
   "sectorMove": "sector with the move",
   "candle": "candle-with",
   "structure": "trend-with",
   "pattern": "three white soldiers",
   "rvol": 3.0609763296145447,
   "gap": -7.2611453701571405,
   "atrPct": 3.866696426396591,
   "spyGap": -0.39982001830409786,
   "spyTrend": "market uptrend",
   "spyVol": 8.210193342259982
  },
  {
   "date": "2025-12-29",
   "sym": "B",
   "formula": "strong move alone (control) -> go with the stock",
   "R": -0.21093389394982953,
   "minute": 35,
   "dir": "short",
   "entry": 43.63,
   "stopDist": 0.5586144583565849,
   "marketAgainst": false,
   "volRatio": 1.323526966311742,
   "vwapWith": true,
   "vwapFar": false,
   "moveATR": 0.8556885573750663,
   "newsHour": "none",
   "newsHourCat": "none",
   "newsNight": "none",
   "newsNightCat": "none",
   "sectorMove": "sector with the move",
   "candle": "candle-none",
   "structure": "range",
   "pattern": "none",
   "rvol": 3.001647211506236,
   "gap": -5.994371649757135,
   "atrPct": 3.0221514251462556,
   "spyGap": -0.39982001830409786,
   "spyTrend": "market uptrend",
   "spyVol": 8.210193342259982
  },
  {
   "date": "2025-12-30",
   "sym": "RARE",
   "formula": "strong move alone (control) -> go with the stock",
   "R": -0.6229492016030403,
   "minute": 35,
   "dir": "long",
   "entry": 22.25,
   "stopDist": 0.8901312691824776,
   "marketAgainst": false,
   "volRatio": 1.170139981993435,
   "vwapWith": true,
   "vwapFar": false,
   "moveATR": 0.8964969860376961,
   "newsHour": "none",
   "newsHourCat": "none",
   "newsNight": "none",
   "newsNightCat": "none",
   "sectorMove": "sector against the move",
   "candle": "candle-against",
   "structure": "range",
   "pattern": "outside bar",
   "rvol": 3.584614536178989,
   "gap": 0.6592327138544629,
   "atrPct": 11.28462601643799,
   "spyGap": -0.05814866615306835,
   "spyTrend": "market uptrend",
   "spyVol": 8.13461301877284
  },
  {
   "date": "2025-12-30",
   "sym": "SIVR",
   "formula": "strong move alone (control) -> go with the stock",
   "R": -0.9610338634551683,
   "minute": 340,
   "dir": "short",
   "entry": 71.8899,
   "stopDist": 1.163623046875,
   "marketAgainst": false,
   "volRatio": 1.8288418900371075,
   "vwapWith": true,
   "vwapFar": false,
   "moveATR": 0.6325416138642967,
   "newsHour": "none",
   "newsHourCat": "none",
   "newsNight": "none",
   "newsNightCat": "none",
   "sectorMove": "sector with the move",
   "candle": "candle-none",
   "structure": "trend-with",
   "pattern": "none",
   "rvol": 2.580353166947777,
   "gap": 4.673298836542106,
   "atrPct": 4.19595779656313,
   "spyGap": -0.05814866615306835,
   "spyTrend": "market uptrend",
   "spyVol": 8.13461301877284
  },
  {
   "date": "2025-12-30",
   "sym": "XPEV",
   "formula": "strong move alone (control) -> go with the stock",
   "R": 0.017396442695367054,
   "minute": 35,
   "dir": "long",
   "entry": 21.725,
   "stopDist": 0.2967515672956194,
   "marketAgainst": false,
   "volRatio": 0.43905762553446176,
   "vwapWith": true,
   "vwapFar": false,
   "moveATR": 0.6874437154927607,
   "newsHour": "none",
   "newsHourCat": "none",
   "newsNight": "none",
   "newsNightCat": "none",
   "sectorMove": "sector flat",
   "candle": "candle-none",
   "structure": "trend-against",
   "pattern": "dragonfly doji",
   "rvol": 2.0088810654113467,
   "gap": 3.5121951219512226,
   "atrPct": 3.6189215523856024,
   "spyGap": -0.05814866615306835,
   "spyTrend": "market uptrend",
   "spyVol": 8.13461301877284
  },
  {
   "date": "2025-12-30",
   "sym": "SBSW",
   "formula": "strong move alone (control) -> go with the stock",
   "R": 0.0039067258455265305,
   "minute": 35,
   "dir": "short",
   "entry": 14.625,
   "stopDist": 0.2819685254778181,
   "marketAgainst": false,
   "volRatio": 0.561854452904316,
   "vwapWith": true,
   "vwapFar": false,
   "moveATR": 0.737670985254568,
   "newsHour": "none",
   "newsHourCat": "none",
   "newsNight": "none",
   "newsNightCat": "none",
   "sectorMove": "sector with the move",
   "candle": "candle-with",
   "structure": "trend-with",
   "pattern": "tweezer top",
   "rvol": 1.953092405415939,
   "gap": 6.478874669664325,
   "atrPct": 4.964234670162475,
   "spyGap": -0.05814866615306835,
   "spyTrend": "market uptrend",
   "spyVol": 8.13461301877284
  },
  {
   "date": "2025-12-31",
   "sym": "ONDS",
   "formula": "strong move alone (control) -> go with the stock",
   "R": -0.02332924531885662,
   "minute": 65,
   "dir": "long",
   "entry": 10.015,
   "stopDist": 0.36369424547467916,
   "marketAgainst": false,
   "volRatio": 4.628282332013894,
   "vwapWith": true,
   "vwapFar": true,
   "moveATR": 0.6876105495527051,
   "newsHour": "none",
   "newsHourCat": "none",
   "newsNight": "none",
   "newsNightCat": "none",
   "sectorMove": "sector flat",
   "candle": "candle-with",
   "structure": "trend-with",
   "pattern": "three white soldiers",
   "rvol": 2.0939591707586716,
   "gap": 3.2258090797010697,
   "atrPct": 10.113855804621542,
   "spyGap": 0.01746557294208806,
   "spyTrend": "market uptrend",
   "spyVol": 8.144027707517612
  },
  {
   "date": "2025-12-31",
   "sym": "COGT",
   "formula": "strong move alone (control) -> go with the stock",
   "R": 0.08893126210816828,
   "minute": 45,
   "dir": "long",
   "entry": 36,
   "stopDist": 0.7197804042271206,
   "marketAgainst": false,
   "volRatio": 1.0355157611759094,
   "vwapWith": true,
   "vwapFar": false,
   "moveATR": 0.6640914328770352,
   "newsHour": "none",
   "newsHourCat": "none",
   "newsNight": "none",
   "newsNightCat": "none",
   "sectorMove": "sector flat",
   "candle": "candle-with",
   "structure": "range",
   "pattern": "outside bar",
   "rvol": 1.9975953590429527,
   "gap": -3.6907299873545685,
   "atrPct": 4.847659111924534,
   "spyGap": 0.01746557294208806,
   "spyTrend": "market uptrend",
   "spyVol": 8.144027707517612
  },
  {
   "date": "2025-12-31",
   "sym": "QXO",
   "formula": "strong move alone (control) -> go with the stock",
   "R": -0.0706246348556342,
   "minute": 40,
   "dir": "short",
   "entry": 20.565,
   "stopDist": 0.2424285343715123,
   "marketAgainst": false,
   "volRatio": 2.049900227948956,
   "vwapWith": true,
   "vwapFar": false,
   "moveATR": 0.6847378772071901,
   "newsHour": "none",
   "newsHourCat": "none",
   "newsNight": "none",
   "newsNightCat": "none",
   "sectorMove": "sector with the move",
   "candle": "candle-with",
   "structure": "trend-with",
   "pattern": "three black crows",
   "rvol": 1.9553024228851594,
   "gap": -0.28517544161826835,
   "atrPct": 2.8805670606292852,
   "spyGap": 0.01746557294208806,
   "spyTrend": "market uptrend",
   "spyVol": 8.144027707517612
  },
  {
   "date": "2025-12-31",
   "sym": "QXO",
   "formula": "afternoon, far from VWAP in the move direction -> go with the stock",
   "R": 0.2387448879789374,
   "minute": 325,
   "dir": "short",
   "entry": 19.585,
   "stopDist": 0.2424285343715123,
   "marketAgainst": false,
   "volRatio": 2.064689225240756,
   "vwapWith": true,
   "vwapFar": true,
   "moveATR": 0.668238169322677,
   "newsHour": "none",
   "newsHourCat": "none",
   "newsNight": "none",
   "newsNightCat": "none",
   "sectorMove": "sector with the move",
   "candle": "candle-with",
   "structure": "trend-with",
   "pattern": "three black crows",
   "rvol": 1.9553024228851594,
   "gap": -0.28517544161826835,
   "atrPct": 2.8805670606292852,
   "spyGap": 0.01746557294208806,
   "spyTrend": "market uptrend",
   "spyVol": 8.144027707517612
  }
 ]
}
```
