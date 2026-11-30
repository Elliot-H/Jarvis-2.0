# Elis year test 2020

Out-of-sample year 2020 (243 sessions, formulas found on 2024-2025, never on 2020). Stop 0.4 x daily range, out after 30 min, costs included; $3,000 at 1% risk, max 3 trades/day:
- midday, stock strong against the market -> go with the stock: 192 trades, 41% wins, avg -0.1R, total -19.3R -> $3,000 became $2,569 (-14.4%, max drawdown 19.1%)
- midday, against the market, S&P flat at the open -> go with the stock: 103 trades, 42% wins, avg -0.02R, total -2.2R -> $3,000 became $3,097 (+3.2%, max drawdown 8.6%)
- midday, against the market, normal volume -> go with the stock: 126 trades, 40% wins, avg -0.12R, total -15.3R -> $3,000 became $2,549 (-15%, max drawdown 16.1%)
- afternoon, far from VWAP in the move direction -> go with the stock: 266 trades, 36% wins, avg -0.11R, total -30.5R -> $3,000 became $2,394 (-20.2%, max drawdown 27.6%)
- strong move alone (control) -> go with the stock: 2501 trades, 41% wins, avg -0.09R, total -217.4R -> $3,000 became $1,424 (-52.5%, max drawdown 53.7%)

```json
{
 "year": "2020",
 "sessions": 243,
 "results": {
  "midday, stock strong against the market -> go with the stock": {
   "trades": 192,
   "winPct": 41,
   "avgR": -0.1,
   "totalR": -19.3,
   "money3k": {
    "start": 3000,
    "end": 2569,
    "returnPct": -14.4,
    "maxDrawdownPct": 19.1
   }
  },
  "midday, against the market, S&P flat at the open -> go with the stock": {
   "trades": 103,
   "winPct": 42,
   "avgR": -0.02,
   "totalR": -2.2,
   "money3k": {
    "start": 3000,
    "end": 3097,
    "returnPct": 3.2,
    "maxDrawdownPct": 8.6
   }
  },
  "midday, against the market, normal volume -> go with the stock": {
   "trades": 126,
   "winPct": 40,
   "avgR": -0.12,
   "totalR": -15.3,
   "money3k": {
    "start": 3000,
    "end": 2549,
    "returnPct": -15,
    "maxDrawdownPct": 16.1
   }
  },
  "afternoon, far from VWAP in the move direction -> go with the stock": {
   "trades": 266,
   "winPct": 36,
   "avgR": -0.11,
   "totalR": -30.5,
   "money3k": {
    "start": 3000,
    "end": 2394,
    "returnPct": -20.2,
    "maxDrawdownPct": 27.6
   }
  },
  "strong move alone (control) -> go with the stock": {
   "trades": 2501,
   "winPct": 41,
   "avgR": -0.09,
   "totalR": -217.4,
   "money3k": {
    "start": 3000,
    "end": 1424,
    "returnPct": -52.5,
    "maxDrawdownPct": 53.7
   }
  }
 },
 "trades": 3188,
 "why": {
  "n": 2501,
  "overall": -0.09,
  "findings": [
   {
    "dim": "latest candle pattern",
    "value": "morning star",
    "n": 34,
    "avgR": 0.3,
    "winPct": 47,
    "z": 2.33,
    "better": true
   },
   {
    "dim": "month",
    "value": "2020-09",
    "n": 204,
    "avgR": 0.07,
    "winPct": 45,
    "z": 2.32,
    "better": true
   },
   {
    "dim": "time of day",
    "value": "11:30-1:00",
    "n": 130,
    "avgR": -0.27,
    "winPct": 32,
    "z": -2.16,
    "better": false
   },
   {
    "dim": "market trend",
    "value": "market downtrend",
    "n": 597,
    "avgR": -0.17,
    "winPct": 37,
    "z": -2.1,
    "better": false
   }
  ],
  "tables": {
   "market trend": {
    "market uptrend": {
     "n": 1904,
     "avgR": -0.06,
     "winPct": 43
    },
    "market downtrend": {
     "n": 597,
     "avgR": -0.17,
     "winPct": 37
    }
   },
   "market volatility": {
    "calm market (<12%)": {
     "n": 750,
     "avgR": -0.09,
     "winPct": 42
    },
    "normal market (12-18%)": {
     "n": 483,
     "avgR": -0.02,
     "winPct": 44
    },
    "nervous market (18-28%)": {
     "n": 825,
     "avgR": -0.09,
     "winPct": 40
    },
    "panicky market (28%+)": {
     "n": 443,
     "avgR": -0.15,
     "winPct": 40
    }
   },
   "S&P gap at the open": {
    "S&P gapped up": {
     "n": 630,
     "avgR": -0.12,
     "winPct": 41
    },
    "S&P gapped down hard": {
     "n": 292,
     "avgR": -0.06,
     "winPct": 42
    },
    "S&P gapped down": {
     "n": 389,
     "avgR": -0.01,
     "winPct": 43
    },
    "S&P flat": {
     "n": 717,
     "avgR": -0.06,
     "winPct": 42
    },
    "S&P gapped up hard": {
     "n": 473,
     "avgR": -0.16,
     "winPct": 39
    }
   },
   "time of day": {
    "first hour": {
     "n": 1863,
     "avgR": -0.08,
     "winPct": 42
    },
    "10:30-11:30": {
     "n": 425,
     "avgR": -0.08,
     "winPct": 43
    },
    "11:30-1:00": {
     "n": 130,
     "avgR": -0.27,
     "winPct": 32
    },
    "1:00-2:30": {
     "n": 55,
     "avgR": -0.13,
     "winPct": 33
    },
    "last 90 min": {
     "n": 28,
     "avgR": 0.22,
     "winPct": 46
    }
   },
   "side": {
    "short": {
     "n": 1249,
     "avgR": -0.07,
     "winPct": 43
    },
    "long": {
     "n": 1252,
     "avgR": -0.1,
     "winPct": 40
    }
   },
   "moving against the market": {
    "no": {
     "n": 2099,
     "avgR": -0.09,
     "winPct": 41
    },
    "yes": {
     "n": 402,
     "avgR": -0.08,
     "winPct": 41
    }
   },
   "volume on the signal candle": {
    "normal": {
     "n": 1031,
     "avgR": -0.07,
     "winPct": 41
    },
    "fading": {
     "n": 1094,
     "avgR": -0.08,
     "winPct": 43
    },
    "rising": {
     "n": 293,
     "avgR": -0.15,
     "winPct": 37
    },
    "surging": {
     "n": 83,
     "avgR": -0.15,
     "winPct": 35
    }
   },
   "price vs VWAP": {
    "with the move, far": {
     "n": 1154,
     "avgR": -0.11,
     "winPct": 39
    },
    "with the move": {
     "n": 1310,
     "avgR": -0.06,
     "winPct": 44
    },
    "against the move": {
     "n": 37,
     "avgR": -0.27,
     "winPct": 38
    }
   },
   "size of the 30-min move": {
    "0.6-0.8x range": {
     "n": 1557,
     "avgR": -0.09,
     "winPct": 43
    },
    "0.8-1.2x range": {
     "n": 713,
     "avgR": -0.11,
     "winPct": 39
    },
    "1.2x+ range": {
     "n": 231,
     "avgR": 0,
     "winPct": 40
    }
   },
   "stock opening gap": {
    "no gap": {
     "n": 432,
     "avgR": -0.08,
     "winPct": 44
    },
    "gap down 4%+": {
     "n": 403,
     "avgR": -0.15,
     "winPct": 38
    },
    "gap up 1-4%": {
     "n": 570,
     "avgR": -0.13,
     "winPct": 40
    },
    "gap up 4%+": {
     "n": 725,
     "avgR": -0.06,
     "winPct": 41
    },
    "gap down 1-4%": {
     "n": 371,
     "avgR": -0.03,
     "winPct": 44
    }
   },
   "opening volume surge": {
    "4-8x": {
     "n": 943,
     "avgR": -0.14,
     "winPct": 40
    },
    "2-4x": {
     "n": 1058,
     "avgR": -0.07,
     "winPct": 42
    },
    "8x+": {
     "n": 490,
     "avgR": -0.03,
     "winPct": 42
    },
    "1-2x normal": {
     "n": 10,
     "avgR": 0.25,
     "winPct": 60
    }
   },
   "stock volatility": {
    "calm stock": {
     "n": 769,
     "avgR": -0.1,
     "winPct": 42
    },
    "normal stock": {
     "n": 1059,
     "avgR": -0.07,
     "winPct": 42
    },
    "jumpy stock": {
     "n": 515,
     "avgR": -0.1,
     "winPct": 41
    },
    "very jumpy stock": {
     "n": 158,
     "avgR": -0.15,
     "winPct": 37
    }
   },
   "news in the last hour": {
    "none": {
     "n": 2501,
     "avgR": -0.09,
     "winPct": 41
    }
   },
   "type of last-hour news": {
    "none": {
     "n": 2501,
     "avgR": -0.09,
     "winPct": 41
    }
   },
   "overnight news": {
    "none": {
     "n": 2501,
     "avgR": -0.09,
     "winPct": 41
    }
   },
   "type of overnight news": {
    "none": {
     "n": 2501,
     "avgR": -0.09,
     "winPct": 41
    }
   },
   "sector": {
    "sector with the move": {
     "n": 1385,
     "avgR": -0.09,
     "winPct": 42
    },
    "sector flat": {
     "n": 524,
     "avgR": -0.08,
     "winPct": 42
    },
    "sector against the move": {
     "n": 446,
     "avgR": -0.1,
     "winPct": 41
    },
    "no sector": {
     "n": 146,
     "avgR": -0.09,
     "winPct": 33
    }
   },
   "candle read": {
    "candle-with": {
     "n": 1229,
     "avgR": -0.13,
     "winPct": 40
    },
    "candle-none": {
     "n": 671,
     "avgR": -0.05,
     "winPct": 42
    },
    "candle-mild": {
     "n": 302,
     "avgR": -0.07,
     "winPct": 42
    },
    "candle-against": {
     "n": 299,
     "avgR": -0.02,
     "winPct": 45
    }
   },
   "chart structure": {
    "trend-with": {
     "n": 1387,
     "avgR": -0.1,
     "winPct": 41
    },
    "range": {
     "n": 1031,
     "avgR": -0.08,
     "winPct": 42
    },
    "trend-against": {
     "n": 83,
     "avgR": -0.01,
     "winPct": 42
    }
   },
   "latest candle pattern": {
    "three black crows": {
     "n": 466,
     "avgR": -0.1,
     "winPct": 42
    },
    "bullish engulfing": {
     "n": 76,
     "avgR": -0.09,
     "winPct": 37
    },
    "three white soldiers": {
     "n": 475,
     "avgR": -0.14,
     "winPct": 40
    },
    "none": {
     "n": 410,
     "avgR": -0.07,
     "winPct": 40
    },
    "bear flag": {
     "n": 16,
     "avgR": -0.1,
     "winPct": 50
    },
    "inside bar": {
     "n": 252,
     "avgR": -0.04,
     "winPct": 44
    },
    "evening star": {
     "n": 25,
     "avgR": -0.11,
     "winPct": 40
    },
    "strong bear candle": {
     "n": 82,
     "avgR": -0.2,
     "winPct": 38
    },
    "bearish engulfing": {
     "n": 75,
     "avgR": -0.16,
     "winPct": 37
    },
    "strong bull candle": {
     "n": 89,
     "avgR": -0.05,
     "winPct": 40
    },
    "spinning top": {
     "n": 81,
     "avgR": -0.1,
     "winPct": 42
    },
    "tweezer bottom": {
     "n": 44,
     "avgR": 0.02,
     "winPct": 43
    },
    "bullish marubozu": {
     "n": 26,
     "avgR": -0.1,
     "winPct": 46
    },
    "outside bar": {
     "n": 115,
     "avgR": -0.03,
     "winPct": 46
    },
    "bull flag": {
     "n": 12,
     "avgR": -0.01,
     "winPct": 50
    },
    "doji": {
     "n": 28,
     "avgR": 0.19,
     "winPct": 54
    },
    "bearish harami": {
     "n": 11,
     "avgR": 0.02,
     "winPct": 45
    },
    "piercing line": {
     "n": 7,
     "avgR": -0.19,
     "winPct": 43
    },
    "bearish marubozu": {
     "n": 30,
     "avgR": -0.03,
     "winPct": 43
    },
    "tweezer top": {
     "n": 33,
     "avgR": -0.21,
     "winPct": 33
    },
    "morning star": {
     "n": 34,
     "avgR": 0.3,
     "winPct": 47
    },
    "bullish harami": {
     "n": 15,
     "avgR": -0.11,
     "winPct": 40
    },
    "shooting star": {
     "n": 14,
     "avgR": 0.19,
     "winPct": 57
    },
    "dragonfly doji": {
     "n": 16,
     "avgR": 0.02,
     "winPct": 56
    },
    "hammer": {
     "n": 19,
     "avgR": -0.23,
     "winPct": 32
    },
    "gravestone doji": {
     "n": 23,
     "avgR": -0.03,
     "winPct": 48
    },
    "dark cloud cover": {
     "n": 6,
     "avgR": -0.76,
     "winPct": 0
    },
    "hanging man": {
     "n": 11,
     "avgR": -0.21,
     "winPct": 36
    },
    "inverted hammer": {
     "n": 10,
     "avgR": -0.41,
     "winPct": 30
    }
   },
   "month": {
    "2020-01": {
     "n": 287,
     "avgR": -0.12,
     "winPct": 41
    },
    "2020-02": {
     "n": 126,
     "avgR": -0.17,
     "winPct": 41
    },
    "2020-03": {
     "n": 185,
     "avgR": -0.14,
     "winPct": 39
    },
    "2020-04": {
     "n": 99,
     "avgR": -0.12,
     "winPct": 42
    },
    "2020-05": {
     "n": 192,
     "avgR": -0.18,
     "winPct": 38
    },
    "2020-06": {
     "n": 182,
     "avgR": -0.07,
     "winPct": 41
    },
    "2020-07": {
     "n": 239,
     "avgR": -0.03,
     "winPct": 42
    },
    "2020-08": {
     "n": 252,
     "avgR": -0.06,
     "winPct": 44
    },
    "2020-09": {
     "n": 204,
     "avgR": 0.07,
     "winPct": 45
    },
    "2020-10": {
     "n": 239,
     "avgR": -0.11,
     "winPct": 39
    },
    "2020-11": {
     "n": 243,
     "avgR": -0.07,
     "winPct": 42
    },
    "2020-12": {
     "n": 253,
     "avgR": -0.1,
     "winPct": 40
    }
   }
  },
  "text": "Overall -0.09R avg over 2501 trades.\nMade money when:\n  + latest candle pattern = morning star: +0.3R avg, 47% wins, 34 trades\n  + month = 2020-09: +0.07R avg, 45% wins, 204 trades\nLost most when:\n  - time of day = 11:30-1:00: -0.27R avg, 32% wins, 130 trades\n  - market trend = market downtrend: -0.17R avg, 37% wins, 597 trades"
 },
 "whyFormula": {
  "n": 192,
  "overall": -0.1,
  "findings": [],
  "tables": {
   "market trend": {
    "market uptrend": {
     "n": 149,
     "avgR": -0.05,
     "winPct": 40
    },
    "market downtrend": {
     "n": 43,
     "avgR": -0.27,
     "winPct": 44
    }
   },
   "market volatility": {
    "calm market (<12%)": {
     "n": 41,
     "avgR": 0.02,
     "winPct": 46
    },
    "normal market (12-18%)": {
     "n": 39,
     "avgR": -0.15,
     "winPct": 33
    },
    "panicky market (28%+)": {
     "n": 30,
     "avgR": -0.29,
     "winPct": 37
    },
    "nervous market (18-28%)": {
     "n": 82,
     "avgR": -0.07,
     "winPct": 44
    }
   },
   "S&P gap at the open": {
    "S&P gapped down hard": {
     "n": 22,
     "avgR": -0.34,
     "winPct": 36
    },
    "S&P flat": {
     "n": 62,
     "avgR": 0.03,
     "winPct": 42
    },
    "S&P gapped up": {
     "n": 40,
     "avgR": -0.04,
     "winPct": 45
    },
    "S&P gapped down": {
     "n": 31,
     "avgR": -0.22,
     "winPct": 39
    },
    "S&P gapped up hard": {
     "n": 37,
     "avgR": -0.14,
     "winPct": 41
    }
   },
   "time of day": {
    "10:30-11:30": {
     "n": 98,
     "avgR": -0.08,
     "winPct": 43
    },
    "11:30-1:00": {
     "n": 94,
     "avgR": -0.13,
     "winPct": 39
    }
   },
   "side": {
    "long": {
     "n": 89,
     "avgR": 0.05,
     "winPct": 52
    },
    "short": {
     "n": 103,
     "avgR": -0.23,
     "winPct": 32
    }
   },
   "moving against the market": {
    "yes": {
     "n": 192,
     "avgR": -0.1,
     "winPct": 41
    }
   },
   "volume on the signal candle": {
    "fading": {
     "n": 44,
     "avgR": -0.22,
     "winPct": 36
    },
    "rising": {
     "n": 37,
     "avgR": -0.08,
     "winPct": 41
    },
    "normal": {
     "n": 100,
     "avgR": -0.08,
     "winPct": 44
    },
    "surging": {
     "n": 11,
     "avgR": 0.07,
     "winPct": 36
    }
   },
   "price vs VWAP": {
    "with the move, far": {
     "n": 119,
     "avgR": 0.01,
     "winPct": 46
    },
    "with the move": {
     "n": 49,
     "avgR": -0.23,
     "winPct": 37
    },
    "against the move": {
     "n": 16,
     "avgR": -0.17,
     "winPct": 31
    },
    "against the move, far": {
     "n": 8,
     "avgR": -0.73,
     "winPct": 13
    }
   },
   "size of the 30-min move": {
    "0.6-0.8x range": {
     "n": 131,
     "avgR": -0.16,
     "winPct": 40
    },
    "0.8-1.2x range": {
     "n": 48,
     "avgR": -0.05,
     "winPct": 44
    },
    "1.2x+ range": {
     "n": 13,
     "avgR": 0.34,
     "winPct": 38
    }
   },
   "stock opening gap": {
    "gap down 1-4%": {
     "n": 24,
     "avgR": -0.15,
     "winPct": 33
    },
    "gap up 1-4%": {
     "n": 33,
     "avgR": -0.06,
     "winPct": 48
    },
    "gap up 4%+": {
     "n": 86,
     "avgR": -0.14,
     "winPct": 40
    },
    "no gap": {
     "n": 20,
     "avgR": 0.21,
     "winPct": 45
    },
    "gap down 4%+": {
     "n": 29,
     "avgR": -0.2,
     "winPct": 41
    }
   },
   "opening volume surge": {
    "8x+": {
     "n": 65,
     "avgR": -0.14,
     "winPct": 35
    },
    "4-8x": {
     "n": 74,
     "avgR": -0.18,
     "winPct": 39
    },
    "2-4x": {
     "n": 53,
     "avgR": 0.05,
     "winPct": 51
    }
   },
   "stock volatility": {
    "calm stock": {
     "n": 52,
     "avgR": -0.16,
     "winPct": 40
    },
    "normal stock": {
     "n": 79,
     "avgR": -0.09,
     "winPct": 41
    },
    "jumpy stock": {
     "n": 49,
     "avgR": -0.05,
     "winPct": 45
    },
    "very jumpy stock": {
     "n": 12,
     "avgR": -0.11,
     "winPct": 33
    }
   },
   "news in the last hour": {
    "none": {
     "n": 192,
     "avgR": -0.1,
     "winPct": 41
    }
   },
   "type of last-hour news": {
    "none": {
     "n": 192,
     "avgR": -0.1,
     "winPct": 41
    }
   },
   "overnight news": {
    "none": {
     "n": 192,
     "avgR": -0.1,
     "winPct": 41
    }
   },
   "type of overnight news": {
    "none": {
     "n": 192,
     "avgR": -0.1,
     "winPct": 41
    }
   },
   "sector": {
    "sector flat": {
     "n": 60,
     "avgR": -0.08,
     "winPct": 47
    },
    "sector with the move": {
     "n": 34,
     "avgR": 0,
     "winPct": 47
    },
    "sector against the move": {
     "n": 87,
     "avgR": -0.16,
     "winPct": 34
    },
    "no sector": {
     "n": 11,
     "avgR": -0.08,
     "winPct": 45
    }
   },
   "candle read": {
    "candle-none": {
     "n": 43,
     "avgR": -0.23,
     "winPct": 40
    },
    "candle-mild": {
     "n": 36,
     "avgR": -0.05,
     "winPct": 47
    },
    "candle-with": {
     "n": 95,
     "avgR": -0.08,
     "winPct": 38
    },
    "candle-against": {
     "n": 18,
     "avgR": 0.01,
     "winPct": 50
    }
   },
   "chart structure": {
    "range": {
     "n": 78,
     "avgR": -0.18,
     "winPct": 37
    },
    "trend-with": {
     "n": 110,
     "avgR": -0.05,
     "winPct": 44
    },
    "trend-against": {
     "n": 4,
     "avgR": 0.09,
     "winPct": 50
    }
   },
   "latest candle pattern": {
    "dragonfly doji": {
     "n": 4,
     "avgR": 0.01,
     "winPct": 50
    },
    "inside bar": {
     "n": 13,
     "avgR": -0.23,
     "winPct": 38
    },
    "evening star": {
     "n": 2,
     "avgR": -0.23,
     "winPct": 50
    },
    "three black crows": {
     "n": 40,
     "avgR": 0.01,
     "winPct": 43
    },
    "none": {
     "n": 25,
     "avgR": -0.18,
     "winPct": 40
    },
    "outside bar": {
     "n": 5,
     "avgR": -0.56,
     "winPct": 20
    },
    "spinning top": {
     "n": 7,
     "avgR": -0.1,
     "winPct": 43
    },
    "strong bull candle": {
     "n": 13,
     "avgR": 0.48,
     "winPct": 62
    },
    "three white soldiers": {
     "n": 34,
     "avgR": -0.15,
     "winPct": 41
    },
    "bear flag": {
     "n": 6,
     "avgR": -0.41,
     "winPct": 17
    },
    "bullish engulfing": {
     "n": 5,
     "avgR": 0.18,
     "winPct": 60
    },
    "strong bear candle": {
     "n": 11,
     "avgR": -0.47,
     "winPct": 27
    },
    "doji": {
     "n": 3,
     "avgR": -0.65,
     "winPct": 33
    },
    "bearish marubozu": {
     "n": 2,
     "avgR": -0.76,
     "winPct": 0
    },
    "hammer": {
     "n": 1,
     "avgR": -0.4,
     "winPct": 0
    },
    "bullish marubozu": {
     "n": 1,
     "avgR": 2.46,
     "winPct": 100
    },
    "tweezer bottom": {
     "n": 1,
     "avgR": -0.2,
     "winPct": 0
    },
    "hanging man": {
     "n": 1,
     "avgR": 0.73,
     "winPct": 100
    },
    "bearish engulfing": {
     "n": 6,
     "avgR": -0.51,
     "winPct": 17
    },
    "shooting star": {
     "n": 2,
     "avgR": -0.3,
     "winPct": 50
    },
    "tweezer top": {
     "n": 2,
     "avgR": -0.63,
     "winPct": 0
    },
    "morning star": {
     "n": 2,
     "avgR": 0.43,
     "winPct": 50
    },
    "bearish harami": {
     "n": 3,
     "avgR": 0.11,
     "winPct": 67
    },
    "piercing line": {
     "n": 2,
     "avgR": 0.8,
     "winPct": 100
    },
    "gravestone doji": {
     "n": 1,
     "avgR": 0.73,
     "winPct": 100
    }
   },
   "month": {
    "2020-01": {
     "n": 17,
     "avgR": -0.08,
     "winPct": 47
    },
    "2020-02": {
     "n": 5,
     "avgR": 0.64,
     "winPct": 40
    },
    "2020-03": {
     "n": 8,
     "avgR": -0.42,
     "winPct": 25
    },
    "2020-04": {
     "n": 7,
     "avgR": -0.58,
     "winPct": 14
    },
    "2020-05": {
     "n": 20,
     "avgR": -0.17,
     "winPct": 35
    },
    "2020-06": {
     "n": 18,
     "avgR": -0.07,
     "winPct": 50
    },
    "2020-07": {
     "n": 27,
     "avgR": -0.21,
     "winPct": 37
    },
    "2020-08": {
     "n": 15,
     "avgR": 0.3,
     "winPct": 47
    },
    "2020-09": {
     "n": 15,
     "avgR": -0.03,
     "winPct": 53
    },
    "2020-10": {
     "n": 16,
     "avgR": 0.04,
     "winPct": 44
    },
    "2020-11": {
     "n": 34,
     "avgR": -0.05,
     "winPct": 44
    },
    "2020-12": {
     "n": 10,
     "avgR": -0.64,
     "winPct": 30
    }
   }
  },
  "text": "Overall -0.1R avg over 192 trades.\nNo group made money with enough trades to trust.\nNo group stood out as worse than the rest."
 },
 "sample": [
  {
   "date": "2020-12-28",
   "sym": "BTBT",
   "formula": "afternoon, far from VWAP in the move direction -> go with the stock",
   "R": 3.475351117525924,
   "minute": 215,
   "dir": "long",
   "entry": 10.9875,
   "stopDist": 0.315571403503418,
   "marketAgainst": false,
   "volRatio": 2.974771873960716,
   "vwapWith": true,
   "vwapFar": true,
   "moveATR": 1.6446357123559174,
   "newsHour": "none",
   "newsHourCat": "none",
   "newsNight": "none",
   "newsNightCat": "none",
   "sectorMove": "no sector",
   "candle": "candle-with",
   "structure": "range",
   "pattern": "morning star",
   "rvol": 2.283331596860457,
   "gap": 15.371330639217096,
   "atrPct": 13.625708358486014,
   "spyGap": 0.737067780316103,
   "spyTrend": "market uptrend",
   "spyVol": 8.880891616449912
  },
  {
   "date": "2020-12-29",
   "sym": "SNAP",
   "formula": "strong move alone (control) -> go with the stock",
   "R": -1.05,
   "minute": 35,
   "dir": "long",
   "entry": 53.7482,
   "stopDist": 0.937828608921596,
   "marketAgainst": true,
   "volRatio": 0.7775128819889261,
   "vwapWith": true,
   "vwapFar": false,
   "moveATR": 0.7581342616723684,
   "newsHour": "none",
   "newsHourCat": "none",
   "newsNight": "none",
   "newsNightCat": "none",
   "sectorMove": "no sector",
   "candle": "candle-with",
   "structure": "range",
   "pattern": "tweezer bottom",
   "rvol": 7.109224789036691,
   "gap": 6.672196001776598,
   "atrPct": 4.858208876600524,
   "spyGap": 0.42716640000066697,
   "spyTrend": "market uptrend",
   "spyVol": 9.094777538029017
  },
  {
   "date": "2020-12-29",
   "sym": "BTBT",
   "formula": "strong move alone (control) -> go with the stock",
   "R": -0.28084032381967355,
   "minute": 50,
   "dir": "short",
   "entry": 9.0515,
   "stopDist": 0.49471426010131836,
   "marketAgainst": false,
   "volRatio": 0.62671062522594,
   "vwapWith": true,
   "vwapFar": false,
   "moveATR": 1.0822408876799894,
   "newsHour": "none",
   "newsHourCat": "none",
   "newsNight": "none",
   "newsNightCat": "none",
   "sectorMove": "no sector",
   "candle": "candle-none",
   "structure": "range",
   "pattern": "inside bar",
   "rvol": 4.852338383626418,
   "gap": -6.1010465689452005,
   "atrPct": 11.79013991648031,
   "spyGap": 0.42716640000066697,
   "spyTrend": "market uptrend",
   "spyVol": 9.094777538029017
  },
  {
   "date": "2020-12-29",
   "sym": "CLOV",
   "formula": "strong move alone (control) -> go with the stock",
   "R": -1.05,
   "minute": 40,
   "dir": "short",
   "entry": 15.9199,
   "stopDist": 0.41414288112095426,
   "marketAgainst": false,
   "volRatio": 0.6016883498858082,
   "vwapWith": true,
   "vwapFar": false,
   "moveATR": 0.7534597701049592,
   "newsHour": "none",
   "newsHourCat": "none",
   "newsNight": "none",
   "newsNightCat": "none",
   "sectorMove": "no sector",
   "candle": "candle-none",
   "structure": "range",
   "pattern": "spinning top",
   "rvol": 3.0331615021843095,
   "gap": -3.222025217674629,
   "atrPct": 6.065361577694202,
   "spyGap": 0.42716640000066697,
   "spyTrend": "market uptrend",
   "spyVol": 9.094777538029017
  },
  {
   "date": "2020-12-29",
   "sym": "ACAD",
   "formula": "strong move alone (control) -> go with the stock",
   "R": -1.05,
   "minute": 35,
   "dir": "short",
   "entry": 52.07,
   "stopDist": 0.7428657531738282,
   "marketAgainst": false,
   "volRatio": 1.0495031499642786,
   "vwapWith": true,
   "vwapFar": false,
   "moveATR": 0.9853731941102335,
   "newsHour": "none",
   "newsHourCat": "none",
   "newsNight": "none",
   "newsNightCat": "none",
   "sectorMove": "sector with the move",
   "candle": "candle-against",
   "structure": "trend-with",
   "pattern": "hammer",
   "rvol": 2.4928818305274336,
   "gap": -0.921568903178005,
   "atrPct": 3.4928802837899537,
   "spyGap": 0.42716640000066697,
   "spyTrend": "market uptrend",
   "spyVol": 9.094777538029017
  },
  {
   "date": "2020-12-29",
   "sym": "TTD",
   "formula": "strong move alone (control) -> go with the stock",
   "R": -0.30940340304681413,
   "minute": 50,
   "dir": "short",
   "entry": 81.3,
   "stopDist": 1.5419998168945312,
   "marketAgainst": false,
   "volRatio": 2.1688232223151584,
   "vwapWith": true,
   "vwapFar": false,
   "moveATR": 0.6329443034342169,
   "newsHour": "none",
   "newsHourCat": "none",
   "newsNight": "none",
   "newsNightCat": "none",
   "sectorMove": "sector with the move",
   "candle": "candle-against",
   "structure": "trend-with",
   "pattern": "bullish harami",
   "rvol": 2.2706699687878844,
   "gap": 1.0088852296630035,
   "atrPct": 4.630073796934039,
   "spyGap": 0.42716640000066697,
   "spyTrend": "market uptrend",
   "spyVol": 9.094777538029017
  },
  {
   "date": "2020-12-29",
   "sym": "LEVI",
   "formula": "strong move alone (control) -> go with the stock",
   "R": -0.4629889987862364,
   "minute": 50,
   "dir": "short",
   "entry": 19.89,
   "stopDist": 0.24213720049176898,
   "marketAgainst": false,
   "volRatio": 1.1419238035264483,
   "vwapWith": true,
   "vwapFar": false,
   "moveATR": 0.6277432781550911,
   "newsHour": "none",
   "newsHourCat": "none",
   "newsNight": "none",
   "newsNightCat": "none",
   "sectorMove": "sector with the move",
   "candle": "candle-none",
   "structure": "trend-with",
   "pattern": "spinning top",
   "rvol": 2.117823290422963,
   "gap": -1.1313326343787122,
   "atrPct": 2.9775848671969474,
   "spyGap": 0.42716640000066697,
   "spyTrend": "market uptrend",
   "spyVol": 9.094777538029017
  },
  {
   "date": "2020-12-29",
   "sym": "DXC",
   "formula": "strong move alone (control) -> go with the stock",
   "R": -0.17508370687868507,
   "minute": 35,
   "dir": "short",
   "entry": 23.52,
   "stopDist": 0.31978585379464286,
   "marketAgainst": false,
   "volRatio": 0.40371137410470653,
   "vwapWith": true,
   "vwapFar": false,
   "moveATR": 0.8005357240236023,
   "newsHour": "none",
   "newsHourCat": "none",
   "newsNight": "none",
   "newsNightCat": "none",
   "sectorMove": "sector flat",
   "candle": "candle-mild",
   "structure": "trend-with",
   "pattern": "three black crows",
   "rvol": 2.0934528747794,
   "gap": 0.5818808693482724,
   "atrPct": 3.322795728313594,
   "spyGap": 0.42716640000066697,
   "spyTrend": "market uptrend",
   "spyVol": 9.094777538029017
  },
  {
   "date": "2020-12-29",
   "sym": "XBI",
   "formula": "strong move alone (control) -> go with the stock",
   "R": -0.5844043743855666,
   "minute": 35,
   "dir": "short",
   "entry": 141.8,
   "stopDist": 1.7215427943638393,
   "marketAgainst": false,
   "volRatio": 2.038767299900394,
   "vwapWith": true,
   "vwapFar": true,
   "moveATR": 1.059514759651399,
   "newsHour": "none",
   "newsHourCat": "none",
   "newsNight": "none",
   "newsNightCat": "none",
   "sectorMove": "sector with the move",
   "candle": "candle-mild",
   "structure": "trend-with",
   "pattern": "three black crows",
   "rvol": 2.042045410628019,
   "gap": 0.32090213340698615,
   "atrPct": 2.938588548830169,
   "spyGap": 0.42716640000066697,
   "spyTrend": "market uptrend",
   "spyVol": 9.094777538029017
  },
  {
   "date": "2020-12-30",
   "sym": "BTBT",
   "formula": "strong move alone (control) -> go with the stock",
   "R": -1.05,
   "minute": 35,
   "dir": "long",
   "entry": 14.155,
   "stopDist": 0.5478971208844866,
   "marketAgainst": false,
   "volRatio": 0.42730392071099155,
   "vwapWith": true,
   "vwapFar": false,
   "moveATR": 0.9892368098686716,
   "newsHour": "none",
   "newsHourCat": "none",
   "newsNight": "none",
   "newsNightCat": "none",
   "sectorMove": "no sector",
   "candle": "candle-none",
   "structure": "range",
   "pattern": "inside bar",
   "rvol": 15.355833493348966,
   "gap": 16.382571132947877,
   "atrPct": 12.971048747940625,
   "spyGap": 0.19374761645574168,
   "spyTrend": "market uptrend",
   "spyVol": 8.564094271623574
  },
  {
   "date": "2020-12-30",
   "sym": "BTBT",
   "formula": "afternoon, far from VWAP in the move direction -> go with the stock",
   "R": -1.05,
   "minute": 245,
   "dir": "long",
   "entry": 15.425,
   "stopDist": 0.5478971208844866,
   "marketAgainst": false,
   "volRatio": 1.913392983407925,
   "vwapWith": true,
   "vwapFar": true,
   "moveATR": 1.0257400131848606,
   "newsHour": "none",
   "newsHourCat": "none",
   "newsNight": "none",
   "newsNightCat": "none",
   "sectorMove": "no sector",
   "candle": "candle-mild",
   "structure": "trend-with",
   "pattern": "strong bull candle",
   "rvol": 15.355833493348966,
   "gap": 16.382571132947877,
   "atrPct": 12.971048747940625,
   "spyGap": 0.19374761645574168,
   "spyTrend": "market uptrend",
   "spyVol": 8.564094271623574
  },
  {
   "date": "2020-12-30",
   "sym": "BGS",
   "formula": "strong move alone (control) -> go with the stock",
   "R": 0.8139920127674782,
   "minute": 35,
   "dir": "short",
   "entry": 29.449,
   "stopDist": 0.28819710867745535,
   "marketAgainst": false,
   "volRatio": 0.7695652728905077,
   "vwapWith": true,
   "vwapFar": true,
   "moveATR": 0.8341513247763034,
   "newsHour": "none",
   "newsHourCat": "none",
   "newsNight": "none",
   "newsNightCat": "none",
   "sectorMove": "sector flat",
   "candle": "candle-with",
   "structure": "trend-with",
   "pattern": "three black crows",
   "rvol": 2.9083949516533183,
   "gap": -1.2607810130843777,
   "atrPct": 2.390487014877283,
   "spyGap": 0.19374761645574168,
   "spyTrend": "market uptrend",
   "spyVol": 8.564094271623574
  },
  {
   "date": "2020-12-30",
   "sym": "CPRI",
   "formula": "strong move alone (control) -> go with the stock",
   "R": -0.4355197132153063,
   "minute": 45,
   "dir": "short",
   "entry": 43.11,
   "stopDist": 0.6744142804827009,
   "marketAgainst": false,
   "volRatio": 1.5078021122539664,
   "vwapWith": true,
   "vwapFar": false,
   "moveATR": 0.6049693961224872,
   "newsHour": "none",
   "newsHourCat": "none",
   "newsNight": "none",
   "newsNightCat": "none",
   "sectorMove": "sector flat",
   "candle": "candle-with",
   "structure": "trend-with",
   "pattern": "three black crows",
   "rvol": 2.138869322933112,
   "gap": 2.1804671221060445,
   "atrPct": 3.9110082981578564,
   "spyGap": 0.19374761645574168,
   "spyTrend": "market uptrend",
   "spyVol": 8.564094271623574
  },
  {
   "date": "2020-12-30",
   "sym": "DXC",
   "formula": "strong move alone (control) -> go with the stock",
   "R": -0.4107470872502866,
   "minute": 35,
   "dir": "long",
   "entry": 24.61,
   "stopDist": 0.33264301845005584,
   "marketAgainst": false,
   "volRatio": 0.6598916007015778,
   "vwapWith": true,
   "vwapFar": false,
   "moveATR": 0.8176933977673093,
   "newsHour": "none",
   "newsHourCat": "none",
   "newsNight": "none",
   "newsNightCat": "none",
   "sectorMove": "sector with the move",
   "candle": "candle-against",
   "structure": "range",
   "pattern": "gravestone doji",
   "rvol": 1.9184610486044777,
   "gap": 0.2958586349929737,
   "atrPct": 3.5148248160960973,
   "spyGap": 0.19374761645574168,
   "spyTrend": "market uptrend",
   "spyVol": 8.564094271623574
  },
  {
   "date": "2020-12-31",
   "sym": "CELH",
   "formula": "strong move alone (control) -> go with the stock",
   "R": -0.7169208344796931,
   "minute": 50,
   "dir": "long",
   "entry": 17.16,
   "stopDist": 0.37485708509172716,
   "marketAgainst": false,
   "volRatio": 1.4086224593858252,
   "vwapWith": true,
   "vwapFar": true,
   "moveATR": 0.9390245349474069,
   "newsHour": "none",
   "newsHourCat": "none",
   "newsNight": "none",
   "newsNightCat": "none",
   "sectorMove": "sector flat",
   "candle": "candle-mild",
   "structure": "trend-with",
   "pattern": "strong bull candle",
   "rvol": 4.552064530921067,
   "gap": 12.086424913346683,
   "atrPct": 6.327769656832813,
   "spyGap": -0.06719855391156271,
   "spyTrend": "market uptrend",
   "spyVol": 8.53713385111616
  },
  {
   "date": "2020-12-31",
   "sym": "ENPH",
   "formula": "strong move alone (control) -> go with the stock",
   "R": -0.102884425553922,
   "minute": 40,
   "dir": "short",
   "entry": 176.261,
   "stopDist": 4.3301973615373885,
   "marketAgainst": false,
   "volRatio": 0.630463634597498,
   "vwapWith": true,
   "vwapFar": false,
   "moveATR": 0.7139536011592738,
   "newsHour": "none",
   "newsHourCat": "none",
   "newsNight": "none",
   "newsNightCat": "none",
   "sectorMove": "sector against the move",
   "candle": "candle-with",
   "structure": "trend-with",
   "pattern": "three black crows",
   "rvol": 4.278085307313503,
   "gap": 2.3304270484614253,
   "atrPct": 6.260043868815577,
   "spyGap": -0.06719855391156271,
   "spyTrend": "market uptrend",
   "spyVol": 8.53713385111616
  },
  {
   "date": "2020-12-31",
   "sym": "BILI",
   "formula": "strong move alone (control) -> go with the stock",
   "R": -1.05,
   "minute": 35,
   "dir": "short",
   "entry": 89.1,
   "stopDist": 2.2162146432059155,
   "marketAgainst": true,
   "volRatio": 0.30647575173095276,
   "vwapWith": true,
   "vwapFar": false,
   "moveATR": 0.7322395441140588,
   "newsHour": "none",
   "newsHourCat": "none",
   "newsNight": "none",
   "newsNightCat": "none",
   "sectorMove": "sector against the move",
   "candle": "candle-with",
   "structure": "range",
   "pattern": "inside bar",
   "rvol": 3.8834106245414493,
   "gap": 0.15898413174861847,
   "atrPct": 5.87232294395265,
   "spyGap": -0.06719855391156271,
   "spyTrend": "market uptrend",
   "spyVol": 8.53713385111616
  },
  {
   "date": "2020-12-31",
   "sym": "BTBT",
   "formula": "strong move alone (control) -> go with the stock",
   "R": 1.9307620188072734,
   "minute": 35,
   "dir": "long",
   "entry": 17.6155,
   "stopDist": 0.6984685625348773,
   "marketAgainst": false,
   "volRatio": 1.6045506133544463,
   "vwapWith": true,
   "vwapFar": true,
   "moveATR": 1.90445221352905,
   "newsHour": "none",
   "newsHourCat": "none",
   "newsNight": "none",
   "newsNightCat": "none",
   "sectorMove": "no sector",
   "candle": "candle-with",
   "structure": "trend-with",
   "pattern": "three white soldiers",
   "rvol": 3.7833900132956204,
   "gap": -3.828380416728616,
   "atrPct": 11.525884160428726,
   "spyGap": -0.06719855391156271,
   "spyTrend": "market uptrend",
   "spyVol": 8.53713385111616
  },
  {
   "date": "2020-12-31",
   "sym": "BTBT",
   "formula": "afternoon, far from VWAP in the move direction -> go with the stock",
   "R": 3.018856803262303,
   "minute": 220,
   "dir": "long",
   "entry": 19.52,
   "stopDist": 0.6984685625348773,
   "marketAgainst": false,
   "volRatio": 2.4808873114951044,
   "vwapWith": true,
   "vwapFar": true,
   "moveATR": 0.6990149967925302,
   "newsHour": "none",
   "newsHourCat": "none",
   "newsNight": "none",
   "newsNightCat": "none",
   "sectorMove": "no sector",
   "candle": "candle-with",
   "structure": "trend-with",
   "pattern": "three white soldiers",
   "rvol": 3.7833900132956204,
   "gap": -3.828380416728616,
   "atrPct": 11.525884160428726,
   "spyGap": -0.06719855391156271,
   "spyTrend": "market uptrend",
   "spyVol": 8.53713385111616
  },
  {
   "date": "2020-12-31",
   "sym": "BIDU",
   "formula": "strong move alone (control) -> go with the stock",
   "R": -1.05,
   "minute": 45,
   "dir": "short",
   "entry": 213.0685,
   "stopDist": 4.5533517020089285,
   "marketAgainst": false,
   "volRatio": 1.0132355199148404,
   "vwapWith": true,
   "vwapFar": true,
   "moveATR": 0.868942321818532,
   "newsHour": "none",
   "newsHourCat": "none",
   "newsNight": "none",
   "newsNightCat": "none",
   "sectorMove": "sector against the move",
   "candle": "candle-with",
   "structure": "trend-with",
   "pattern": "three black crows",
   "rvol": 2.133867958290121,
   "gap": 2.1627259534606535,
   "atrPct": 5.182980012724639,
   "spyGap": -0.06719855391156271,
   "spyTrend": "market uptrend",
   "spyVol": 8.53713385111616
  }
 ]
}
```
