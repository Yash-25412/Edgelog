//+------------------------------------------------------------------+
//| EdgeLogSync.mq5                                                   |
//| Sends your closed trades and 1-minute candles to EdgeLog.         |
//| Read-only: it never opens, changes or closes any order.           |
//+------------------------------------------------------------------+
#property copyright   "EdgeLog"
#property version     "1.00"
#property description "Sends closed trades and 1-minute candles to your EdgeLog journal."
#property description "Read-only: never opens, changes or closes orders."

input string InpKey         = "";      // EdgeLog sync key (from the Connect MT5 page)
input string InpUrl         = "";      // EdgeLog sync address (from the Connect MT5 page)
input int    InpEveryMin    = 5;       // Sync every N minutes
input int    InpHistoryDays = 365;     // First sync: days of trade history to send
input bool   InpSendCandles = true;    // Send 1-minute candles of this chart's symbol
input int    InpCandleDays  = 30;      // First sync: days of 1-minute candles to send

string g_prefix;
string g_status = "starting";
int    g_every  = 300;   // seconds between syncs

//--- helpers --------------------------------------------------------
string Esc(string s)
  {
   StringReplace(s, "\\", "\\\\");
   StringReplace(s, "\"", "\\\"");
   StringReplace(s, "\r", " ");
   StringReplace(s, "\n", " ");
   StringReplace(s, "\t", " ");
   return s;
  }

string Num(double v) { return DoubleToString(v, 8); }

string Stamp(datetime t) { return TimeToString(t, TIME_DATE | TIME_SECONDS); }

void Show(string s)
  {
   g_status = s;
   Comment("EdgeLog Sync\n", s);
   Print("EdgeLog Sync: ", s);
  }

datetime GvGet(string name, datetime fallback)
  {
   string n = g_prefix + name;
   if(GlobalVariableCheck(n)) return (datetime)GlobalVariableGet(n);
   return fallback;
  }

void GvSet(string name, datetime v) { GlobalVariableSet(g_prefix + name, (double)v); }

// POST a JSON body; returns the HTTP status (or -1) and fills reply
int Post(string body, string &reply)
  {
   char data[];
   char result[];
   string headers = "Content-Type: application/json\r\nX-EdgeLog-Key: " + InpKey + "\r\n";
   string result_headers;
   int n = StringToCharArray(body, data, 0, WHOLE_ARRAY, CP_UTF8);
   if(n > 0) ArrayResize(data, n - 1);   // drop the trailing zero
   ResetLastError();
   int code = WebRequest("POST", InpUrl, headers, 30000, data, result, result_headers);
   if(code == -1)
     {
      int err = GetLastError();
      if(err == 4014) reply = "MetaTrader blocked the address. Tools > Options > Expert Advisors: tick 'Allow WebRequest for listed URL' and add " + InpUrl;
      else reply = "Could not reach EdgeLog (error " + IntegerToString(err) + "). Check your internet connection.";
      return -1;
     }
   reply = CharArrayToString(result, 0, WHOLE_ARRAY, CP_UTF8);
   return code;
  }

string AccountJson()
  {
   return "\"account\":{\"login\":\"" + IntegerToString(AccountInfoInteger(ACCOUNT_LOGIN)) +
          "\",\"server\":\"" + Esc(AccountInfoString(ACCOUNT_SERVER)) +
          "\",\"company\":\"" + Esc(AccountInfoString(ACCOUNT_COMPANY)) +
          "\",\"currency\":\"" + Esc(AccountInfoString(ACCOUNT_CURRENCY)) +
          "\",\"balance\":" + Num(AccountInfoDouble(ACCOUNT_BALANCE)) + "}";
  }

//--- deals ----------------------------------------------------------
string TypeName(long t)
  {
   if(t == DEAL_TYPE_BUY) return "buy";
   if(t == DEAL_TYPE_SELL) return "sell";
   if(t == DEAL_TYPE_BALANCE) return "balance";
   if(t == DEAL_TYPE_CREDIT) return "credit";
   return "other";
  }

string EntryName(long e)
  {
   if(e == DEAL_ENTRY_IN) return "in";
   if(e == DEAL_ENTRY_OUT) return "out";
   if(e == DEAL_ENTRY_INOUT) return "inout";
   if(e == DEAL_ENTRY_OUT_BY) return "out_by";
   return "";
  }

string ReasonName(long r)
  {
   if(r == DEAL_REASON_SL) return "sl";
   if(r == DEAL_REASON_TP) return "tp";
   if(r == DEAL_REASON_SO) return "so";
   return "";
  }

string DealJson(ulong t)
  {
   return "{\"ticket\":\"" + IntegerToString((long)t) +
          "\",\"order\":\"" + IntegerToString(HistoryDealGetInteger(t, DEAL_ORDER)) +
          "\",\"position\":\"" + IntegerToString(HistoryDealGetInteger(t, DEAL_POSITION_ID)) +
          "\",\"time\":\"" + Stamp((datetime)HistoryDealGetInteger(t, DEAL_TIME)) +
          "\",\"type\":\"" + TypeName(HistoryDealGetInteger(t, DEAL_TYPE)) +
          "\",\"entry\":\"" + EntryName(HistoryDealGetInteger(t, DEAL_ENTRY)) +
          "\",\"reason\":\"" + ReasonName(HistoryDealGetInteger(t, DEAL_REASON)) +
          "\",\"symbol\":\"" + Esc(HistoryDealGetString(t, DEAL_SYMBOL)) +
          "\",\"comment\":\"" + Esc(HistoryDealGetString(t, DEAL_COMMENT)) +
          "\",\"volume\":" + Num(HistoryDealGetDouble(t, DEAL_VOLUME)) +
          ",\"price\":" + Num(HistoryDealGetDouble(t, DEAL_PRICE)) +
          ",\"commission\":" + Num(HistoryDealGetDouble(t, DEAL_COMMISSION)) +
          ",\"fee\":" + Num(HistoryDealGetDouble(t, DEAL_FEE)) +
          ",\"swap\":" + Num(HistoryDealGetDouble(t, DEAL_SWAP)) +
          ",\"profit\":" + Num(HistoryDealGetDouble(t, DEAL_PROFIT)) +
          ",\"sl\":" + Num(HistoryDealGetDouble(t, DEAL_SL)) +
          ",\"tp\":" + Num(HistoryDealGetDouble(t, DEAL_TP)) + "}";
  }

string OrderJson(ulong t)
  {
   return "{\"ticket\":\"" + IntegerToString((long)t) +
          "\",\"position\":\"" + IntegerToString(HistoryOrderGetInteger(t, ORDER_POSITION_ID)) +
          "\",\"sl\":" + Num(HistoryOrderGetDouble(t, ORDER_SL)) +
          ",\"tp\":" + Num(HistoryOrderGetDouble(t, ORDER_TP)) + "}";
  }

bool InList(ulong &list[], ulong v)
  {
   for(int i = 0; i < ArraySize(list); i++) if(list[i] == v) return true;
   return false;
  }

void Add(ulong &list[], ulong v)
  {
   int n = ArraySize(list);
   ArrayResize(list, n + 1);
   list[n] = v;
  }

bool SyncDeals()
  {
   datetime now = TimeCurrent();
   datetime last = GvGet("deals", 0);
   datetime from = (last == 0) ? now - (datetime)InpHistoryDays * 86400 : last - 2 * 86400;   // 2 days overlap; EdgeLog skips repeats
   if(!HistorySelect(from, now + 86400)) { Show("Could not read trade history."); return false; }

   ulong deals[];
   ulong orders[];
   ulong closedPositions[];
   for(int i = 0; i < HistoryDealsTotal(); i++)
     {
      ulong t = HistoryDealGetTicket(i);
      if(t == 0) continue;
      Add(deals, t);
      long e = HistoryDealGetInteger(t, DEAL_ENTRY);
      ulong pos = (ulong)HistoryDealGetInteger(t, DEAL_POSITION_ID);
      if((e == DEAL_ENTRY_OUT || e == DEAL_ENTRY_OUT_BY) && pos > 0 && !InList(closedPositions, pos)) Add(closedPositions, pos);
     }
   for(int i = 0; i < HistoryOrdersTotal(); i++)
     {
      ulong t = HistoryOrderGetTicket(i);
      if(t > 0) Add(orders, t);
     }

   string dj = "", oj = "";
   for(int i = 0; i < ArraySize(deals); i++) dj += (i ? "," : "") + DealJson(deals[i]);
   for(int i = 0; i < ArraySize(orders); i++) oj += (i ? "," : "") + OrderJson(orders[i]);

   // a position closed in the window but opened before it: add its earlier deals and entry order
   for(int p = 0; p < ArraySize(closedPositions); p++)
     {
      if(!HistorySelectByPosition(closedPositions[p])) continue;
      for(int i = 0; i < HistoryDealsTotal(); i++)
        {
         ulong t = HistoryDealGetTicket(i);
         if(t == 0 || InList(deals, t)) continue;
         Add(deals, t);
         dj += (StringLen(dj) ? "," : "") + DealJson(t);
        }
      for(int i = 0; i < HistoryOrdersTotal(); i++)
        {
         ulong t = HistoryOrderGetTicket(i);
         if(t == 0 || InList(orders, t)) continue;
         Add(orders, t);
         oj += (StringLen(oj) ? "," : "") + OrderJson(t);
        }
     }

   string body = "{" + AccountJson() + ",\"window_from\":\"" + Stamp(from) + "\",\"deals\":[" + dj + "],\"orders\":[" + oj + "],\"candles\":[]}";
   string reply;
   int code = Post(body, reply);
   if(code != 200) { Show("Trades not synced (" + IntegerToString(code) + "): " + reply); return false; }
   GvSet("deals", now);
   Show("Trades synced " + TimeToString(TimeLocal(), TIME_MINUTES) + ". " + reply);
   return true;
  }

//--- candles --------------------------------------------------------
bool SyncCandles()
  {
   if(!InpSendCandles) return true;
   datetime now = TimeCurrent();
   string sym = _Symbol;
   datetime last = GvGet("bars." + sym, 0);
   datetime from = (last == 0) ? now - (datetime)InpCandleDays * 86400 : last - 600;   // 10 minutes overlap
   int sent = 0;
   // one broker day per request keeps every request small
   while(from < now && !IsStopped())
     {
      datetime to = from + 86400;
      if(to > now) to = now;
      MqlRates r[];
      int n = CopyRates(sym, PERIOD_M1, from, to, r);
      if(n < 0) { Show("Candles for " + sym + " are still loading from the broker; will retry."); return false; }
      if(n > 0)
        {
         string bj = "";
         for(int i = 0; i < n; i++)
            bj += (i ? "," : "") + "[\"" + TimeToString(r[i].time, TIME_DATE | TIME_MINUTES) + "\"," +
                  Num(r[i].open) + "," + Num(r[i].high) + "," + Num(r[i].low) + "," + Num(r[i].close) + "," + IntegerToString(r[i].tick_volume) + "]";
         string body = "{" + AccountJson() + ",\"deals\":[],\"orders\":[],\"candles\":[{\"symbol\":\"" + Esc(sym) + "\",\"bars\":[" + bj + "]}]}";
         string reply;
         int code = Post(body, reply);
         if(code != 200) { Show("Candles not synced (" + IntegerToString(code) + "): " + reply); return false; }
         sent += n;
         GvSet("bars." + sym, r[n - 1].time);
        }
      from = to;
     }
   if(sent > 0) Show(g_status + "\nCandles: " + IntegerToString(sent) + " new 1-minute bars of " + sym + ".");
   return true;
  }

void SyncAll()
  {
   if(StringLen(InpKey) < 10 || StringFind(InpUrl, "http") != 0)
     {
      Show("Paste your sync key and sync address into the EA settings (Inputs tab).");
      return;
     }
   if(!TerminalInfoInteger(TERMINAL_CONNECTED)) { Show("Waiting for the broker connection."); return; }
   if(SyncDeals()) SyncCandles();
  }

//--- events ---------------------------------------------------------
int OnInit()
  {
   g_prefix = "EdgeLog." + IntegerToString(AccountInfoInteger(ACCOUNT_LOGIN)) + ".";
   g_every = (InpEveryMin < 1 ? 1 : InpEveryMin) * 60;
   EventSetTimer(g_every);
   Show("Connecting…");
   SyncAll();
   return INIT_SUCCEEDED;
  }

void OnDeinit(const int reason)
  {
   EventKillTimer();
   Comment("");
  }

void OnTimer()
  {
   EventSetTimer(g_every);   // back to the normal pace after a quick sync
   SyncAll();
  }

// sync right away when a position closes
void OnTradeTransaction(const MqlTradeTransaction &trans, const MqlTradeRequest &request, const MqlTradeResult &result)
  {
   if(trans.type == TRADE_TRANSACTION_DEAL_ADD) EventSetTimer(5);   // let the deal settle, then sync
  }

void OnTick() { }
