# Elis year test 2022

Out-of-sample year 2022 (191 sessions, formulas found on 2024-2025, never on 2022). Stop 0.4 x daily range, out after 30 min, costs included; $3,000 at 1% risk, max 3 trades/day:
- midday, stock strong against the market -> go with the stock: 91 trades, 38% wins, avg -0.07R, total -6.4R -> $3,000 became $2,746 (-8.5%, max drawdown 18.8%)
- midday, against the market, S&P flat at the open -> go with the stock: 45 trades, 27% wins, avg -0.23R, total -10.5R -> $3,000 became $2,706 (-9.8%, max drawdown 14.9%)
- midday, against the market, normal volume -> go with the stock: 56 trades, 39% wins, avg -0.05R, total -2.9R -> $3,000 became $2,805 (-6.5%, max drawdown 13.7%)
- afternoon, far from VWAP in the move direction -> go with the stock: 109 trades, 40% wins, avg -0.05R, total -5.1R -> $3,000 became $2,806 (-6.5%, max drawdown 8.4%)
- strong move alone (control) -> go with the stock: 1815 trades, 46% wins, avg -0.02R, total -45R -> $3,000 became $3,035 (+1.2%, max drawdown 19.3%)

```json
{
 "year": "2022",
 "sessions": 191,
 "results": {
  "midday, stock strong against the market -> go with the stock": {
   "trades": 91,
   "winPct": 38,
   "avgR": -0.07,
   "totalR": -6.4,
   "money3k": {
    "start": 3000,
    "end": 2746,
    "returnPct": -8.5,
    "maxDrawdownPct": 18.8
   }
  },
  "midday, against the market, S&P flat at the open -> go with the stock": {
   "trades": 45,
   "winPct": 27,
   "avgR": -0.23,
   "totalR": -10.5,
   "money3k": {
    "start": 3000,
    "end": 2706,
    "returnPct": -9.8,
    "maxDrawdownPct": 14.9
   }
  },
  "midday, against the market, normal volume -> go with the stock": {
   "trades": 56,
   "winPct": 39,
   "avgR": -0.05,
   "totalR": -2.9,
   "money3k": {
    "start": 3000,
    "end": 2805,
    "returnPct": -6.5,
    "maxDrawdownPct": 13.7
   }
  },
  "afternoon, far from VWAP in the move direction -> go with the stock": {
   "trades": 109,
   "winPct": 40,
   "avgR": -0.05,
   "totalR": -5.1,
   "money3k": {
    "start": 3000,
    "end": 2806,
    "returnPct": -6.5,
    "maxDrawdownPct": 8.4
   }
  },
  "strong move alone (control) -> go with the stock": {
   "trades": 1815,
   "winPct": 46,
   "avgR": -0.02,
   "totalR": -45,
   "money3k": {
    "start": 3000,
    "end": 3035,
    "returnPct": 1.2,
    "maxDrawdownPct": 19.3
   }
  }
 },
 "trades": 2116,
 "why": {
  "n": 1815,
  "overall": -0.02,
  "findings": [
   {
    "dim": "stock volatility",
    "value": "jumpy stock",
    "n": 411,
    "avgR": 0.13,
    "winPct": 52,
    "z": 3.56,
    "better": true
   },
   {
    "dim": "month",
    "value": "2022-03",
    "n": 125,
    "avgR": 0.17,
    "winPct": 60,
    "z": 2.47,
    "better": true
   },
   {
    "dim": "month",
    "value": "2022-06",
    "n": 143,
    "avgR": -0.2,
    "winPct": 36,
    "z": -2.38,
    "better": false
   },
   {
    "dim": "stock volatility",
    "value": "normal stock",
    "n": 873,
    "avgR": -0.09,
    "winPct": 42,
    "z": -2.19,
    "better": false
   },
   {
    "dim": "time of day",
    "value": "10:30-11:30",
    "n": 296,
    "avgR": -0.13,
    "winPct": 42,
    "z": -2.05,
    "better": false
   },
   {
    "dim": "time of day",
    "value": "11:30-1:00",
    "n": 76,
    "avgR": 0.18,
    "winPct": 59,
    "z": 2.02,
    "better": true
   },
   {
    "dim": "latest candle pattern",
    "value": "inside bar",
    "n": 115,
    "avgR": 0.14,
    "winPct": 55,
    "z": 2,
    "better": true
   }
  ],
  "tables": {
   "market trend": {
    "market uptrend": {
     "n": 866,
     "avgR": -0.05,
     "winPct": 44
    },
    "market downtrend": {
     "n": 949,
     "avgR": -0.01,
     "winPct": 47
    }
   },
   "market volatility": {
    "normal market (12-18%)": {
     "n": 262,
     "avgR": -0.02,
     "winPct": 48
    },
    "nervous market (18-28%)": {
     "n": 1134,
     "avgR": -0.02,
     "winPct": 46
    },
    "panicky market (28%+)": {
     "n": 419,
     "avgR": -0.05,
     "winPct": 43
    }
   },
   "S&P gap at the open": {
    "S&P gapped up": {
     "n": 346,
     "avgR": -0.03,
     "winPct": 45
    },
    "S&P flat": {
     "n": 566,
     "avgR": 0.01,
     "winPct": 49
    },
    "S&P gapped down": {
     "n": 288,
     "avgR": -0.08,
     "winPct": 42
    },
    "S&P gapped down hard": {
     "n": 352,
     "avgR": 0,
     "winPct": 45
    },
    "S&P gapped up hard": {
     "n": 263,
     "avgR": -0.06,
     "winPct": 46
    }
   },
   "time of day": {
    "10:30-11:30": {
     "n": 296,
     "avgR": -0.13,
     "winPct": 42
    },
    "first hour": {
     "n": 1376,
     "avgR": -0.01,
     "winPct": 46
    },
    "1:00-2:30": {
     "n": 30,
     "avgR": -0.11,
     "winPct": 47
    },
    "11:30-1:00": {
     "n": 76,
     "avgR": 0.18,
     "winPct": 59
    },
    "last 90 min": {
     "n": 37,
     "avgR": -0.02,
     "winPct": 57
    }
   },
   "side": {
    "long": {
     "n": 967,
     "avgR": 0,
     "winPct": 46
    },
    "short": {
     "n": 848,
     "avgR": -0.05,
     "winPct": 46
    }
   },
   "moving against the market": {
    "no": {
     "n": 1537,
     "avgR": -0.02,
     "winPct": 46
    },
    "yes": {
     "n": 278,
     "avgR": -0.06,
     "winPct": 44
    }
   },
   "volume on the signal candle": {
    "normal": {
     "n": 799,
     "avgR": -0.01,
     "winPct": 47
    },
    "rising": {
     "n": 180,
     "avgR": -0.06,
     "winPct": 46
    },
    "fading": {
     "n": 794,
     "avgR": -0.02,
     "winPct": 45
    },
    "surging": {
     "n": 42,
     "avgR": -0.25,
     "winPct": 38
    }
   },
   "price vs VWAP": {
    "with the move, far": {
     "n": 834,
     "avgR": -0.01,
     "winPct": 47
    },
    "against the move": {
     "n": 18,
     "avgR": 0.54,
     "winPct": 61
    },
    "with the move": {
     "n": 962,
     "avgR": -0.05,
     "winPct": 44
    },
    "against the move, far": {
     "n": 1,
     "avgR": 0.13,
     "winPct": 100
    }
   },
   "size of the 30-min move": {
    "0.6-0.8x range": {
     "n": 1193,
     "avgR": -0.03,
     "winPct": 46
    },
    "0.8-1.2x range": {
     "n": 481,
     "avgR": 0.01,
     "winPct": 48
    },
    "1.2x+ range": {
     "n": 141,
     "avgR": -0.09,
     "winPct": 40
    }
   },
   "stock opening gap": {
    "gap up 1-4%": {
     "n": 314,
     "avgR": 0,
     "winPct": 47
    },
    "gap up 4%+": {
     "n": 467,
     "avgR": -0.04,
     "winPct": 44
    },
    "no gap": {
     "n": 332,
     "avgR": -0.01,
     "winPct": 48
    },
    "gap down 4%+": {
     "n": 424,
     "avgR": -0.06,
     "winPct": 45
    },
    "gap down 1-4%": {
     "n": 278,
     "avgR": 0,
     "winPct": 47
    }
   },
   "opening volume surge": {
    "4-8x": {
     "n": 714,
     "avgR": -0.01,
     "winPct": 46
    },
    "2-4x": {
     "n": 786,
     "avgR": -0.04,
     "winPct": 46
    },
    "8x+": {
     "n": 297,
     "avgR": -0.03,
     "winPct": 43
    },
    "1-2x normal": {
     "n": 18,
     "avgR": 0.22,
     "winPct": 56
    }
   },
   "stock volatility": {
    "normal stock": {
     "n": 873,
     "avgR": -0.09,
     "winPct": 42
    },
    "calm stock": {
     "n": 444,
     "avgR": -0.07,
     "winPct": 45
    },
    "jumpy stock": {
     "n": 411,
     "avgR": 0.13,
     "winPct": 52
    },
    "very jumpy stock": {
     "n": 87,
     "avgR": 0.13,
     "winPct": 57
    }
   },
   "news in the last hour": {
    "none": {
     "n": 1815,
     "avgR": -0.02,
     "winPct": 46
    }
   },
   "type of last-hour news": {
    "none": {
     "n": 1815,
     "avgR": -0.02,
     "winPct": 46
    }
   },
   "overnight news": {
    "none": {
     "n": 1815,
     "avgR": -0.02,
     "winPct": 46
    }
   },
   "type of overnight news": {
    "none": {
     "n": 1815,
     "avgR": -0.02,
     "winPct": 46
    }
   },
   "sector": {
    "sector with the move": {
     "n": 1286,
     "avgR": -0.03,
     "winPct": 46
    },
    "sector against the move": {
     "n": 234,
     "avgR": -0.11,
     "winPct": 39
    },
    "no sector": {
     "n": 23,
     "avgR": 0.39,
     "winPct": 52
    },
    "sector flat": {
     "n": 272,
     "avgR": 0.03,
     "winPct": 49
    }
   },
   "candle read": {
    "candle-mild": {
     "n": 223,
     "avgR": -0.1,
     "winPct": 41
    },
    "candle-with": {
     "n": 971,
     "avgR": -0.03,
     "winPct": 46
    },
    "candle-against": {
     "n": 183,
     "avgR": -0.02,
     "winPct": 46
    },
    "candle-none": {
     "n": 438,
     "avgR": 0.02,
     "winPct": 48
    }
   },
   "chart structure": {
    "trend-with": {
     "n": 1111,
     "avgR": -0.04,
     "winPct": 46
    },
    "range": {
     "n": 646,
     "avgR": -0.01,
     "winPct": 46
    },
    "trend-against": {
     "n": 58,
     "avgR": 0.02,
     "winPct": 48
    }
   },
   "latest candle pattern": {
    "strong bull candle": {
     "n": 63,
     "avgR": -0.2,
     "winPct": 33
    },
    "three white soldiers": {
     "n": 435,
     "avgR": 0.03,
     "winPct": 48
    },
    "inside bar": {
     "n": 115,
     "avgR": 0.14,
     "winPct": 55
    },
    "spinning top": {
     "n": 50,
     "avgR": 0.01,
     "winPct": 46
    },
    "three black crows": {
     "n": 365,
     "avgR": -0.05,
     "winPct": 45
    },
    "bearish marubozu": {
     "n": 20,
     "avgR": -0.08,
     "winPct": 45
    },
    "none": {
     "n": 289,
     "avgR": -0.01,
     "winPct": 47
    },
    "strong bear candle": {
     "n": 55,
     "avgR": -0.15,
     "winPct": 45
    },
    "hanging man": {
     "n": 15,
     "avgR": -0.12,
     "winPct": 27
    },
    "dragonfly doji": {
     "n": 21,
     "avgR": -0.36,
     "winPct": 33
    },
    "bullish engulfing": {
     "n": 52,
     "avgR": 0.11,
     "winPct": 48
    },
    "outside bar": {
     "n": 78,
     "avgR": -0.12,
     "winPct": 42
    },
    "bear flag": {
     "n": 6,
     "avgR": -0.47,
     "winPct": 17
    },
    "bearish engulfing": {
     "n": 44,
     "avgR": -0.24,
     "winPct": 34
    },
    "tweezer bottom": {
     "n": 33,
     "avgR": -0.03,
     "winPct": 42
    },
    "bull flag": {
     "n": 8,
     "avgR": -0.09,
     "winPct": 38
    },
    "doji": {
     "n": 23,
     "avgR": 0.08,
     "winPct": 48
    },
    "hammer": {
     "n": 16,
     "avgR": -0.38,
     "winPct": 25
    },
    "inverted hammer": {
     "n": 12,
     "avgR": 0.13,
     "winPct": 58
    },
    "tweezer top": {
     "n": 16,
     "avgR": 0.19,
     "winPct": 63
    },
    "morning star": {
     "n": 7,
     "avgR": -0.52,
     "winPct": 14
    },
    "bullish marubozu": {
     "n": 16,
     "avgR": -0.11,
     "winPct": 50
    },
    "bullish harami": {
     "n": 7,
     "avgR": 0.31,
     "winPct": 57
    },
    "gravestone doji": {
     "n": 15,
     "avgR": 0.02,
     "winPct": 60
    },
    "shooting star": {
     "n": 11,
     "avgR": 0.18,
     "winPct": 73
    },
    "dark cloud cover": {
     "n": 14,
     "avgR": -0.09,
     "winPct": 43
    },
    "bearish harami": {
     "n": 7,
     "avgR": -0.13,
     "winPct": 43
    },
    "piercing line": {
     "n": 8,
     "avgR": 0.24,
     "winPct": 50
    },
    "evening star": {
     "n": 14,
     "avgR": -0.12,
     "winPct": 36
    }
   },
   "month": {
    "2022-01": {
     "n": 113,
     "avgR": -0.05,
     "winPct": 48
    },
    "2022-02": {
     "n": 127,
     "avgR": -0.04,
     "winPct": 46
    },
    "2022-03": {
     "n": 125,
     "avgR": 0.17,
     "winPct": 60
    },
    "2022-04": {
     "n": 92,
     "avgR": 0.11,
     "winPct": 53
    },
    "2022-05": {
     "n": 224,
     "avgR": 0.03,
     "winPct": 51
    },
    "2022-06": {
     "n": 143,
     "avgR": -0.2,
     "winPct": 36
    },
    "2022-07": {
     "n": 169,
     "avgR": -0.14,
     "winPct": 40
    },
    "2022-08": {
     "n": 273,
     "avgR": 0.02,
     "winPct": 44
    },
    "2022-09": {
     "n": 98,
     "avgR": -0.12,
     "winPct": 39
    },
    "2022-10": {
     "n": 187,
     "avgR": -0.09,
     "winPct": 43
    },
    "2022-11": {
     "n": 217,
     "avgR": -0.01,
     "winPct": 46
    },
    "2022-12": {
     "n": 47,
     "avgR": 0.12,
     "winPct": 47
    }
   }
  },
  "text": "Overall -0.02R avg over 1815 trades.\nMade money when:\n  + stock volatility = jumpy stock: +0.13R avg, 52% wins, 411 trades\n  + month = 2022-03: +0.17R avg, 60% wins, 125 trades\n  + time of day = 11:30-1:00: +0.18R avg, 59% wins, 76 trades\n  + latest candle pattern = inside bar: +0.14R avg, 55% wins, 115 trades\nLost most when:\n  - month = 2022-06: -0.2R avg, 36% wins, 143 trades\n  - stock volatility = normal stock: -0.09R avg, 42% wins, 873 trades\n  - time of day = 10:30-11:30: -0.13R avg, 42% wins, 296 trades"
 },
 "whyFormula": {
  "n": 91,
  "overall": -0.07,
  "findings": [],
  "tables": {
   "market trend": {
    "market downtrend": {
     "n": 51,
     "avgR": 0.01,
     "winPct": 41
    },
    "market uptrend": {
     "n": 40,
     "avgR": -0.17,
     "winPct": 35
    }
   },
   "market volatility": {
    "normal market (12-18%)": {
     "n": 9,
     "avgR": 0.62,
     "winPct": 78
    },
    "nervous market (18-28%)": {
     "n": 71,
     "avgR": -0.12,
     "winPct": 35
    },
    "panicky market (28%+)": {
     "n": 11,
     "avgR": -0.3,
     "winPct": 27
    }
   },
   "S&P gap at the open": {
    "S&P flat": {
     "n": 30,
     "avgR": -0.07,
     "winPct": 33
    },
    "S&P gapped down": {
     "n": 11,
     "avgR": 0.19,
     "winPct": 36
    },
    "S&P gapped up": {
     "n": 22,
     "avgR": -0.39,
     "winPct": 23
    },
    "S&P gapped up hard": {
     "n": 11,
     "avgR": 0.03,
     "winPct": 64
    },
    "S&P gapped down hard": {
     "n": 17,
     "avgR": 0.11,
     "winPct": 53
    }
   },
   "time of day": {
    "10:30-11:30": {
     "n": 55,
     "avgR": -0.12,
     "winPct": 33
    },
    "11:30-1:00": {
     "n": 36,
     "avgR": 0,
     "winPct": 47
    }
   },
   "side": {
    "long": {
     "n": 45,
     "avgR": -0.06,
     "winPct": 36
    },
    "short": {
     "n": 46,
     "avgR": -0.08,
     "winPct": 41
    }
   },
   "moving against the market": {
    "yes": {
     "n": 91,
     "avgR": -0.07,
     "winPct": 38
    }
   },
   "volume on the signal candle": {
    "normal": {
     "n": 44,
     "avgR": -0.09,
     "winPct": 34
    },
    "fading": {
     "n": 26,
     "avgR": 0.03,
     "winPct": 42
    },
    "rising": {
     "n": 16,
     "avgR": -0.1,
     "winPct": 50
    },
    "surging": {
     "n": 5,
     "avgR": -0.32,
     "winPct": 20
    }
   },
   "price vs VWAP": {
    "against the move": {
     "n": 12,
     "avgR": -0.39,
     "winPct": 33
    },
    "with the move, far": {
     "n": 43,
     "avgR": -0.09,
     "winPct": 37
    },
    "with the move": {
     "n": 33,
     "avgR": -0.05,
     "winPct": 36
    },
    "against the move, far": {
     "n": 3,
     "avgR": 1.3,
     "winPct": 100
    }
   },
   "size of the 30-min move": {
    "0.6-0.8x range": {
     "n": 71,
     "avgR": -0.12,
     "winPct": 38
    },
    "1.2x+ range": {
     "n": 3,
     "avgR": -1.05,
     "winPct": 0
    },
    "0.8-1.2x range": {
     "n": 17,
     "avgR": 0.32,
     "winPct": 47
    }
   },
   "stock opening gap": {
    "no gap": {
     "n": 6,
     "avgR": 0.42,
     "winPct": 67
    },
    "gap down 4%+": {
     "n": 30,
     "avgR": -0.13,
     "winPct": 33
    },
    "gap up 4%+": {
     "n": 22,
     "avgR": 0.09,
     "winPct": 55
    },
    "gap up 1-4%": {
     "n": 12,
     "avgR": -0.27,
     "winPct": 33
    },
    "gap down 1-4%": {
     "n": 21,
     "avgR": -0.18,
     "winPct": 24
    }
   },
   "opening volume surge": {
    "2-4x": {
     "n": 29,
     "avgR": 0.09,
     "winPct": 55
    },
    "4-8x": {
     "n": 37,
     "avgR": -0.41,
     "winPct": 22
    },
    "8x+": {
     "n": 25,
     "avgR": 0.24,
     "winPct": 44
    }
   },
   "stock volatility": {
    "calm stock": {
     "n": 34,
     "avgR": 0.1,
     "winPct": 41
    },
    "normal stock": {
     "n": 26,
     "avgR": -0.31,
     "winPct": 35
    },
    "jumpy stock": {
     "n": 26,
     "avgR": -0.06,
     "winPct": 38
    },
    "very jumpy stock": {
     "n": 5,
     "avgR": -0.01,
     "winPct": 40
    }
   },
   "news in the last hour": {
    "none": {
     "n": 91,
     "avgR": -0.07,
     "winPct": 38
    }
   },
   "type of last-hour news": {
    "none": {
     "n": 91,
     "avgR": -0.07,
     "winPct": 38
    }
   },
   "overnight news": {
    "none": {
     "n": 91,
     "avgR": -0.07,
     "winPct": 38
    }
   },
   "type of overnight news": {
    "none": {
     "n": 91,
     "avgR": -0.07,
     "winPct": 38
    }
   },
   "sector": {
    "sector against the move": {
     "n": 44,
     "avgR": -0.2,
     "winPct": 34
    },
    "sector with the move": {
     "n": 19,
     "avgR": 0.13,
     "winPct": 42
    },
    "sector flat": {
     "n": 23,
     "avgR": -0.08,
     "winPct": 35
    },
    "no sector": {
     "n": 5,
     "avgR": 0.4,
     "winPct": 80
    }
   },
   "candle read": {
    "candle-mild": {
     "n": 14,
     "avgR": 0.21,
     "winPct": 50
    },
    "candle-with": {
     "n": 45,
     "avgR": -0.21,
     "winPct": 33
    },
    "candle-against": {
     "n": 15,
     "avgR": -0.09,
     "winPct": 33
    },
    "candle-none": {
     "n": 17,
     "avgR": 0.07,
     "winPct": 47
    }
   },
   "chart structure": {
    "range": {
     "n": 27,
     "avgR": 0.11,
     "winPct": 44
    },
    "trend-with": {
     "n": 60,
     "avgR": -0.18,
     "winPct": 33
    },
    "trend-against": {
     "n": 4,
     "avgR": 0.34,
     "winPct": 75
    }
   },
   "latest candle pattern": {
    "strong bull candle": {
     "n": 5,
     "avgR": 0.93,
     "winPct": 80
    },
    "three white soldiers": {
     "n": 18,
     "avgR": -0.28,
     "winPct": 33
    },
    "gravestone doji": {
     "n": 3,
     "avgR": -0.18,
     "winPct": 33
    },
    "none": {
     "n": 12,
     "avgR": 0.2,
     "winPct": 42
    },
    "inside bar": {
     "n": 7,
     "avgR": -0.36,
     "winPct": 43
    },
    "three black crows": {
     "n": 26,
     "avgR": -0.01,
     "winPct": 42
    },
    "shooting star": {
     "n": 1,
     "avgR": -0.29,
     "winPct": 0
    },
    "hammer": {
     "n": 2,
     "avgR": -0.62,
     "winPct": 0
    },
    "strong bear candle": {
     "n": 1,
     "avgR": -0.16,
     "winPct": 0
    },
    "tweezer top": {
     "n": 2,
     "avgR": -0.44,
     "winPct": 0
    },
    "bearish harami": {
     "n": 1,
     "avgR": 0.3,
     "winPct": 100
    },
    "tweezer bottom": {
     "n": 3,
     "avgR": -0.81,
     "winPct": 0
    },
    "outside bar": {
     "n": 3,
     "avgR": -0.17,
     "winPct": 0
    },
    "spinning top": {
     "n": 2,
     "avgR": -0.19,
     "winPct": 50
    },
    "bullish engulfing": {
     "n": 2,
     "avgR": -0.07,
     "winPct": 50
    },
    "bearish engulfing": {
     "n": 1,
     "avgR": 0.89,
     "winPct": 100
    },
    "inverted hammer": {
     "n": 1,
     "avgR": -0.18,
     "winPct": 0
    },
    "dark cloud cover": {
     "n": 1,
     "avgR": 0.15,
     "winPct": 100
    }
   },
   "month": {
    "2022-01": {
     "n": 3,
     "avgR": 0.42,
     "winPct": 100
    },
    "2022-02": {
     "n": 6,
     "avgR": -0.78,
     "winPct": 0
    },
    "2022-03": {
     "n": 8,
     "avgR": -0.23,
     "winPct": 50
    },
    "2022-04": {
     "n": 2,
     "avgR": -0.61,
     "winPct": 0
    },
    "2022-05": {
     "n": 12,
     "avgR": -0.56,
     "winPct": 17
    },
    "2022-06": {
     "n": 4,
     "avgR": -0.12,
     "winPct": 25
    },
    "2022-07": {
     "n": 3,
     "avgR": -0.53,
     "winPct": 33
    },
    "2022-08": {
     "n": 25,
     "avgR": 0.25,
     "winPct": 48
    },
    "2022-09": {
     "n": 11,
     "avgR": 0.16,
     "winPct": 36
    },
    "2022-10": {
     "n": 6,
     "avgR": 0.33,
     "winPct": 67
    },
    "2022-11": {
     "n": 10,
     "avgR": -0.09,
     "winPct": 40
    },
    "2022-12": {
     "n": 1,
     "avgR": -0.09,
     "winPct": 0
    }
   }
  },
  "text": "Overall -0.07R avg over 91 trades.\nNo group made money with enough trades to trust.\nNo group stood out as worse than the rest."
 },
 "sample": [
  {
   "date": "2022-12-23",
   "sym": "TSLA",
   "formula": "strong move alone (control) -> go with the stock",
   "R": -1.05,
   "minute": 70,
   "dir": "long",
   "entry": 128.57,
   "stopDist": 4.06891108921596,
   "marketAgainst": false,
   "volRatio": 1.5475058360450273,
   "vwapWith": true,
   "vwapFar": false,
   "moveATR": 0.6301440222656861,
   "newsHour": "none",
   "newsHourCat": "none",
   "newsNight": "none",
   "newsNightCat": "none",
   "sectorMove": "sector with the move",
   "candle": "candle-with",
   "structure": "trend-with",
   "pattern": "three white soldiers",
   "rvol": 1.5399842918018805,
   "gap": 0.813722806777295,
   "atrPct": 8.115099997500199,
   "spyGap": -0.28104675805642465,
   "spyTrend": "market downtrend",
   "spyVol": 21.27822499546992
  },
  {
   "date": "2022-12-27",
   "sym": "NINE",
   "formula": "strong move alone (control) -> go with the stock",
   "R": -0.7939488192809617,
   "minute": 90,
   "dir": "short",
   "entry": 13.5,
   "stopDist": 0.4301371165684292,
   "marketAgainst": false,
   "volRatio": 0.42295291326043943,
   "vwapWith": true,
   "vwapFar": false,
   "moveATR": 0.6091080957862863,
   "newsHour": "none",
   "newsHourCat": "none",
   "newsNight": "none",
   "newsNightCat": "none",
   "sectorMove": "sector with the move",
   "candle": "candle-none",
   "structure": "trend-with",
   "pattern": "doji",
   "rvol": 2.5634584525338058,
   "gap": 0.5809697863243146,
   "atrPct": 7.80931558222849,
   "spyGap": -0.03133991302437522,
   "spyTrend": "market downtrend",
   "spyVol": 20.887878380045194
  },
  {
   "date": "2022-12-27",
   "sym": "LVS",
   "formula": "strong move alone (control) -> go with the stock",
   "R": -0.37833210776995735,
   "minute": 55,
   "dir": "long",
   "entry": 48.425,
   "stopDist": 0.5329969133649554,
   "marketAgainst": false,
   "volRatio": 0.9243641574126197,
   "vwapWith": true,
   "vwapFar": true,
   "moveATR": 0.697940251945292,
   "newsHour": "none",
   "newsHourCat": "none",
   "newsNight": "none",
   "newsNightCat": "none",
   "sectorMove": "sector with the move",
   "candle": "candle-with",
   "structure": "trend-with",
   "pattern": "three white soldiers",
   "rvol": 2.090326005253602,
   "gap": 1.3757513670219934,
   "atrPct": 2.864342799442106,
   "spyGap": -0.03133991302437522,
   "spyTrend": "market downtrend",
   "spyVol": 20.887878380045194
  },
  {
   "date": "2022-12-27",
   "sym": "WYNN",
   "formula": "strong move alone (control) -> go with the stock",
   "R": 0.8706967768622663,
   "minute": 45,
   "dir": "long",
   "entry": 84.455,
   "stopDist": 1.1024259294782366,
   "marketAgainst": false,
   "volRatio": 1.6403530680592608,
   "vwapWith": true,
   "vwapFar": false,
   "moveATR": 0.6004938584067195,
   "newsHour": "none",
   "newsHourCat": "none",
   "newsNight": "none",
   "newsNightCat": "none",
   "sectorMove": "sector with the move",
   "candle": "candle-with",
   "structure": "trend-with",
   "pattern": "three white soldiers",
   "rvol": 1.7470603337612323,
   "gap": 0.9043592272761858,
   "atrPct": 3.414351811219639,
   "spyGap": -0.03133991302437522,
   "spyTrend": "market downtrend",
   "spyVol": 20.887878380045194
  },
  {
   "date": "2022-12-28",
   "sym": "WB",
   "formula": "strong move alone (control) -> go with the stock",
   "R": 0.10088992067359752,
   "minute": 45,
   "dir": "short",
   "entry": 18.56,
   "stopDist": 0.46391435350690574,
   "marketAgainst": false,
   "volRatio": 0.16169593072408384,
   "vwapWith": true,
   "vwapFar": true,
   "moveATR": 0.9139618052229318,
   "newsHour": "none",
   "newsHourCat": "none",
   "newsNight": "none",
   "newsNightCat": "none",
   "sectorMove": "sector flat",
   "candle": "candle-with",
   "structure": "trend-with",
   "pattern": "outside bar",
   "rvol": 1.719065965000442,
   "gap": 0.21538461538461728,
   "atrPct": 5.947619916755201,
   "spyGap": -0.01572991542854174,
   "spyTrend": "market downtrend",
   "spyVol": 20.90232003665888
  },
  {
   "date": "2022-12-28",
   "sym": "TTE",
   "formula": "strong move alone (control) -> go with the stock",
   "R": 0.24992202210007647,
   "minute": 50,
   "dir": "short",
   "entry": 62.87,
   "stopDist": 0.5501429966517857,
   "marketAgainst": false,
   "volRatio": 1.007501475009131,
   "vwapWith": true,
   "vwapFar": true,
   "moveATR": 0.625291973348041,
   "newsHour": "none",
   "newsHourCat": "none",
   "newsNight": "none",
   "newsNightCat": "none",
   "sectorMove": "sector with the move",
   "candle": "candle-with",
   "structure": "trend-with",
   "pattern": "three black crows",
   "rvol": 1.7069863727522283,
   "gap": 0.9782248681543093,
   "atrPct": 2.170018094747823,
   "spyGap": -0.01572991542854174,
   "spyTrend": "market downtrend",
   "spyVol": 20.90232003665888
  },
  {
   "date": "2022-12-28",
   "sym": "TGTX",
   "formula": "strong move alone (control) -> go with the stock",
   "R": 6.592586765855037,
   "minute": 180,
   "dir": "long",
   "entry": 7.6401,
   "stopDist": 0.30709421975272044,
   "marketAgainst": false,
   "volRatio": 1.1509558510309663,
   "vwapWith": true,
   "vwapFar": false,
   "moveATR": 0.6709341522803928,
   "newsHour": "none",
   "newsHourCat": "none",
   "newsNight": "none",
   "newsNightCat": "none",
   "sectorMove": "sector flat",
   "candle": "candle-with",
   "structure": "trend-with",
   "pattern": "three white soldiers",
   "rvol": 1.514900841090637,
   "gap": 1.1508929202427742,
   "atrPct": 9.817589930035691,
   "spyGap": -0.01572991542854174,
   "spyTrend": "market downtrend",
   "spyVol": 20.90232003665888
  },
  {
   "date": "2022-12-28",
   "sym": "TGTX",
   "formula": "afternoon, far from VWAP in the move direction -> go with the stock",
   "R": -1.05,
   "minute": 210,
   "dir": "long",
   "entry": 9.68,
   "stopDist": 0.30709421975272044,
   "marketAgainst": false,
   "volRatio": 36.14322270305831,
   "vwapWith": true,
   "vwapFar": true,
   "moveATR": 2.657034706342015,
   "newsHour": "none",
   "newsHourCat": "none",
   "newsNight": "none",
   "newsNightCat": "none",
   "sectorMove": "sector with the move",
   "candle": "candle-mild",
   "structure": "trend-with",
   "pattern": "strong bear candle",
   "rvol": 1.514900841090637,
   "gap": 1.1508929202427742,
   "atrPct": 9.817589930035691,
   "spyGap": -0.01572991542854174,
   "spyTrend": "market downtrend",
   "spyVol": 20.90232003665888
  },
  {
   "date": "2022-12-29",
   "sym": "TGTX",
   "formula": "strong move alone (control) -> go with the stock",
   "R": 0.35068695130965083,
   "minute": 35,
   "dir": "long",
   "entry": 9.68,
   "stopDist": 0.42427136557442807,
   "marketAgainst": false,
   "volRatio": 0.5211036464308096,
   "vwapWith": true,
   "vwapFar": false,
   "moveATR": 0.7070946199582077,
   "newsHour": "none",
   "newsHourCat": "none",
   "newsNight": "none",
   "newsNightCat": "none",
   "sectorMove": "sector with the move",
   "candle": "candle-with",
   "structure": "range",
   "pattern": "tweezer bottom",
   "rvol": 5.774141557951931,
   "gap": 8.392434499427504,
   "atrPct": 12.537569848148545,
   "spyGap": 0.7885085512171708,
   "spyTrend": "market downtrend",
   "spyVol": 17.18158376587343
  },
  {
   "date": "2022-12-29",
   "sym": "EDR",
   "formula": "strong move alone (control) -> go with the stock",
   "R": -0.09008015121618783,
   "minute": 35,
   "dir": "long",
   "entry": 21.51,
   "stopDist": 0.24950005667550224,
   "marketAgainst": false,
   "volRatio": 0.2643976973376765,
   "vwapWith": true,
   "vwapFar": true,
   "moveATR": 0.7054106614047977,
   "newsHour": "none",
   "newsHourCat": "none",
   "newsNight": "none",
   "newsNightCat": "none",
   "sectorMove": "sector with the move",
   "candle": "candle-none",
   "structure": "trend-with",
   "pattern": "dragonfly doji",
   "rvol": 4.101572372166652,
   "gap": 0.9161052602634223,
   "atrPct": 3.0074741975521584,
   "spyGap": 0.7885085512171708,
   "spyTrend": "market downtrend",
   "spyVol": 17.18158376587343
  },
  {
   "date": "2022-12-29",
   "sym": "EDU",
   "formula": "strong move alone (control) -> go with the stock",
   "R": 0.8165329809512131,
   "minute": 35,
   "dir": "long",
   "entry": 34.445,
   "stopDist": 1.0328516278948103,
   "marketAgainst": false,
   "volRatio": 0.7529239430844413,
   "vwapWith": true,
   "vwapFar": true,
   "moveATR": 1.2799515092932958,
   "newsHour": "none",
   "newsHourCat": "none",
   "newsNight": "none",
   "newsNightCat": "none",
   "sectorMove": "sector with the move",
   "candle": "candle-against",
   "structure": "trend-with",
   "pattern": "dark cloud cover",
   "rvol": 3.193881338245811,
   "gap": -7.836125970810059,
   "atrPct": 7.099612718089279,
   "spyGap": 0.7885085512171708,
   "spyTrend": "market downtrend",
   "spyVol": 17.18158376587343
  },
  {
   "date": "2022-12-29",
   "sym": "SE",
   "formula": "strong move alone (control) -> go with the stock",
   "R": -1.05,
   "minute": 45,
   "dir": "long",
   "entry": 51.2,
   "stopDist": 1.4786714826311385,
   "marketAgainst": false,
   "volRatio": 0.718468658309953,
   "vwapWith": true,
   "vwapFar": true,
   "moveATR": 0.6086544648839416,
   "newsHour": "none",
   "newsHourCat": "none",
   "newsNight": "none",
   "newsNightCat": "none",
   "sectorMove": "sector with the move",
   "candle": "candle-with",
   "structure": "trend-with",
   "pattern": "three white soldiers",
   "rvol": 1.9186801245428868,
   "gap": -0.3475024025107798,
   "atrPct": 7.556579813865402,
   "spyGap": 0.7885085512171708,
   "spyTrend": "market downtrend",
   "spyVol": 17.18158376587343
  },
  {
   "date": "2022-12-29",
   "sym": "CCEP",
   "formula": "strong move alone (control) -> go with the stock",
   "R": 0.025703503193562877,
   "minute": 35,
   "dir": "long",
   "entry": 55.64,
   "stopDist": 0.3962828499930246,
   "marketAgainst": false,
   "volRatio": 0.19831891223733003,
   "vwapWith": true,
   "vwapFar": false,
   "moveATR": 0.6258156264000936,
   "newsHour": "none",
   "newsHourCat": "none",
   "newsNight": "none",
   "newsNightCat": "none",
   "sectorMove": "sector with the move",
   "candle": "candle-with",
   "structure": "trend-with",
   "pattern": "bull flag",
   "rvol": 1.9068796229394962,
   "gap": -0.32502900802373613,
   "atrPct": 1.7889257960902356,
   "spyGap": 0.7885085512171708,
   "spyTrend": "market downtrend",
   "spyVol": 17.18158376587343
  },
  {
   "date": "2022-12-29",
   "sym": "LUV",
   "formula": "strong move alone (control) -> go with the stock",
   "R": 0.007795515423502326,
   "minute": 45,
   "dir": "long",
   "entry": 33.255,
   "stopDist": 0.5190714154924665,
   "marketAgainst": false,
   "volRatio": 1.3444769723389323,
   "vwapWith": true,
   "vwapFar": false,
   "moveATR": 0.6049263947661142,
   "newsHour": "none",
   "newsHourCat": "none",
   "newsNight": "none",
   "newsNightCat": "none",
   "sectorMove": "sector with the move",
   "candle": "candle-with",
   "structure": "trend-with",
   "pattern": "three white soldiers",
   "rvol": 1.834020625342681,
   "gap": 0.4970530603199741,
   "atrPct": 4.031309705165518,
   "spyGap": 0.7885085512171708,
   "spyTrend": "market downtrend",
   "spyVol": 17.18158376587343
  },
  {
   "date": "2022-12-29",
   "sym": "DINO",
   "formula": "strong move alone (control) -> go with the stock",
   "R": 0.21141329432987555,
   "minute": 35,
   "dir": "long",
   "entry": 51.385,
   "stopDist": 0.707691628592355,
   "marketAgainst": false,
   "volRatio": 0.88045216249665,
   "vwapWith": true,
   "vwapFar": false,
   "moveATR": 0.8054355555028484,
   "newsHour": "none",
   "newsHourCat": "none",
   "newsNight": "none",
   "newsNightCat": "none",
   "sectorMove": "sector with the move",
   "candle": "candle-none",
   "structure": "trend-with",
   "pattern": "dragonfly doji",
   "rvol": 1.6366344688806411,
   "gap": 0.04087409503266137,
   "atrPct": 3.615837033407375,
   "spyGap": 0.7885085512171708,
   "spyTrend": "market downtrend",
   "spyVol": 17.18158376587343
  },
  {
   "date": "2022-12-30",
   "sym": "FUTU",
   "formula": "strong move alone (control) -> go with the stock",
   "R": 0.6629821789618053,
   "minute": 40,
   "dir": "short",
   "entry": 45.11,
   "stopDist": 1.448142787388393,
   "marketAgainst": false,
   "volRatio": 0.56990859312384,
   "vwapWith": true,
   "vwapFar": true,
   "moveATR": 0.7899773488932748,
   "newsHour": "none",
   "newsHourCat": "none",
   "newsNight": "none",
   "newsNightCat": "none",
   "sectorMove": "sector with the move",
   "candle": "candle-with",
   "structure": "trend-with",
   "pattern": "three black crows",
   "rvol": 13.938404906384653,
   "gap": -24.800543006713184,
   "atrPct": 6.145572870223022,
   "spyGap": -0.7302322197940581,
   "spyTrend": "market downtrend",
   "spyVol": 18.853751691472432
  },
  {
   "date": "2022-12-30",
   "sym": "TGTX",
   "formula": "strong move alone (control) -> go with the stock",
   "R": -0.3158458630044175,
   "minute": 70,
   "dir": "long",
   "entry": 11.2685,
   "stopDist": 0.48336279732840404,
   "marketAgainst": false,
   "volRatio": 1.54066922280693,
   "vwapWith": true,
   "vwapFar": false,
   "moveATR": 0.6152728378016681,
   "newsHour": "none",
   "newsHourCat": "none",
   "newsNight": "none",
   "newsNightCat": "none",
   "sectorMove": "sector flat",
   "candle": "candle-with",
   "structure": "trend-with",
   "pattern": "bullish engulfing",
   "rvol": 4.64150071586456,
   "gap": 4.9038500016964415,
   "atrPct": 11.619298438895346,
   "spyGap": -0.7302322197940581,
   "spyTrend": "market downtrend",
   "spyVol": 18.853751691472432
  },
  {
   "date": "2022-12-30",
   "sym": "TIP",
   "formula": "afternoon, far from VWAP in the move direction -> go with the stock",
   "R": -1.05,
   "minute": 210,
   "dir": "long",
   "entry": 106.8,
   "stopDist": 0.24625113351004468,
   "marketAgainst": false,
   "volRatio": 3.1625174344999247,
   "vwapWith": true,
   "vwapFar": true,
   "moveATR": 0.7959354225348289,
   "newsHour": "none",
   "newsHourCat": "none",
   "newsNight": "none",
   "newsNightCat": "none",
   "sectorMove": "sector flat",
   "candle": "candle-with",
   "structure": "range",
   "pattern": "bullish marubozu",
   "rvol": 2.9018999111549917,
   "gap": -0.3465737437493899,
   "atrPct": 0.5766465169132756,
   "spyGap": -0.7302322197940581,
   "spyTrend": "market downtrend",
   "spyVol": 18.853751691472432
  },
  {
   "date": "2022-12-30",
   "sym": "TIP",
   "formula": "strong move alone (control) -> go with the stock",
   "R": -1.05,
   "minute": 210,
   "dir": "long",
   "entry": 106.8,
   "stopDist": 0.24625113351004468,
   "marketAgainst": false,
   "volRatio": 3.1625174344999247,
   "vwapWith": true,
   "vwapFar": true,
   "moveATR": 0.7959354225348289,
   "newsHour": "none",
   "newsHourCat": "none",
   "newsNight": "none",
   "newsNightCat": "none",
   "sectorMove": "sector flat",
   "candle": "candle-with",
   "structure": "range",
   "pattern": "bullish marubozu",
   "rvol": 2.9018999111549917,
   "gap": -0.3465737437493899,
   "atrPct": 0.5766465169132756,
   "spyGap": -0.7302322197940581,
   "spyTrend": "market downtrend",
   "spyVol": 18.853751691472432
  },
  {
   "date": "2022-12-30",
   "sym": "BLNK",
   "formula": "strong move alone (control) -> go with the stock",
   "R": 0.030683099272757183,
   "minute": 50,
   "dir": "long",
   "entry": 11.08,
   "stopDist": 0.309854234967913,
   "marketAgainst": false,
   "volRatio": 1.8508699569298144,
   "vwapWith": true,
   "vwapFar": true,
   "moveATR": 0.7681031050766385,
   "newsHour": "none",
   "newsHourCat": "none",
   "newsNight": "none",
   "newsNightCat": "none",
   "sectorMove": "sector with the move",
   "candle": "candle-mild",
   "structure": "trend-with",
   "pattern": "strong bull candle",
   "rvol": 1.9303763372551013,
   "gap": -0.09813131300369093,
   "atrPct": 7.601919718534907,
   "spyGap": -0.7302322197940581,
   "spyTrend": "market downtrend",
   "spyVol": 18.853751691472432
  }
 ]
}
```
