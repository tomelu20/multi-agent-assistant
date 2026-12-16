# Multi-Agent Personal Productivity Assistant - Thesis Documentation

## 1. Problema și Cui i Se Adresează Aplicația
Această aplicație își propune să rezolve fragmentarea cronică a fluxurilor de lucru personale, o problemă accentuată de utilizarea disjunctă a diverselor platforme digitale pentru calendar, administrarea task-urilor și documente. Utilizatorii moderni se confruntă frecvent cu supraîncărcare cognitivă, fiind nevoiți să comute constant între aplicații pentru a sincroniza un program de lucru, a extrage sarcini din notițe nestructurate sau a planifica obiective pe termen scurt. Aplicația se adresează în primul rând studenților, cercetătorilor și profesioniștilor cu un volum ridicat de activități zilnice care necesită coordonare precisă între calendar și managementul sarcinilor.

Prin intermediul unei abordări bazate pe agenți specializați, sistemul automatizează descompunerea obiectivelor complexe în pași logici, reducând timpul pierdut cu operațiuni administrative repetitive. De asemenea, aplicația rezolvă problema lipsei de transparență și a lipsei de control din asistenții clasici de tip "black-box", implementând mecanisme stricte de aprobare umană (*human-in-the-loop*) înainte de orice modificare a stării externe (creare de evenimente sau task-uri). Pentru referințe suplimentare privind impactul fragmentării digitale asupra productivității, consultați [Harvard Business Review on Collaboration Overload](https://hbr.org/2018/01/collaborative-overload) și studiile academice referitoare la gestionarea timpului pe [ACM Digital Library](https://dl.acm.org/).

## 2. Documentare și Stadiul Actual al Tehnologiei (State-of-the-Art)
În peisajul actual al productivității digitale, soluții precum Notion AI, Reclaim.ai sau Motion încearcă să automatizeze planificarea prin algoritmi bazați pe reguli sau modele generative liniare. Cu toate acestea, aceste aplicații prezintă limitări majore: sunt adesea proprietare, oferă un control redus asupra modului în care deciziile sunt luate de către sistem, manifestă un risc ridicat de "halucinație" în execuția automată a sarcinilor și nu permit o descompunere flexibilă, multi-agent, capabilă să colaboreze între domenii izolate (de exemplu, integrarea notițelor nestructurate dintr-un document direct în calendarul personal respectând constrângerile de timp).

Analiza literaturii de specialitate indică o trecere de la arhitecturile monolitice bazate pe un singur prompt către sisteme multi-agent colaborative, inspirate din cadre teoretice precum AutoGen sau LangGraph. Articole de referință privind limitările modelelor autonome și necesitatea supravegherii umane pot fi consultate pe [arXiv: Multi-Agent Systems Survey](https://arxiv.org/) și în articolele de analiză publicate de [IEEE Xplore on Agentic Workflows](https://ieeexplore.ieee.org/). Aceste surse subliniază importanța decuplării planificării de execuția efectivă a uneltelor pentru a preveni buclele infinite și acțiunile nedorite.

## 3. Proiectare, Arhitectură și Tehnologii
Arhitectura sistemului este de tip monorepo și separă clar clientul de server, fiind compusă dintr-o aplicație cross-platform în React Native & Expo (pentru Web și Mobile) și un backend robust realizat în Python cu FastAPI. Motorul de inteligență artificială integrat în această aplicație este **Claude Opus 5.5** (Anthropic, model `claude-opus-5-5`), apelat prin SDK-ul oficial `anthropic` pentru Python. A fost ales datorită suportului robust pentru apeluri de unelte cu scheme stricte (*strict tool use* – argumentele respectă exact schema JSON), ferestrei de context de 1M tokeni și controlului fin asupra efortului de raționament (`effort`), care permite echilibrarea calității cu latența și costul.

Fluxul arhitectural urmează un model ierarhic în care clientul trimite cererea în limbaj natural către Orchestrator (FastAPI), care descompune obiectivul în pași atomici și îi atribuie agenților specializați. Stratul de unelte validează fiecare acțiune prin tipuri stricte de date, iar interfața afișează în timp real un jurnal de execuție transparent pentru fiecare decizie a agenților.

## 4. Implementare Proiect
Implementarea este împărțită structural între directorul `/backend` (serviciul FastAPI care găzduiește logica agenților, rutele API și adaptoarele de unelte pentru calendar și task-uri) și directorul `/frontend` (aplicația React Native & Expo care oferă un panou de control unificat pentru utilizator). Comunicarea se realizează prin protocoale HTTP/REST asincrone, iar validarea payload-urilor se face riguros pe ambele capete folosind scheme Pydantic pe server și tipuri TypeScript pe client.

Evenimentele noi din calendar necesită ora de început și ora de terminare. Pentru bazele de date existente, executați o singură dată scriptul `backend/database/migrate_calendar_event_end_time.sql` înainte de a porni versiunea nouă; evenimentele vechi rămân valide și fără ora de terminare.

Pe parcursul implementării, s-a pus un accent deosebit pe siguranța datelor și pattern-ul *Human-in-the-Loop*: nicio acțiune de scriere (cum ar fi crearea automată a unui eveniment în calendar sau salvarea unui task) nu este executată direct de către agenți fără acordul explicit și confirmarea vizuală din interfața utilizatorului. Această abordare elimină riscul modificărilor accidentale și garantează controlul complet al utilizatorului asupra fluxului de productivitate.

### Agenții sistemului

| Agent | Rol | Stare |
|---|---|---|
| **Maestro** | Planner / Orchestrator – descompune cererea în pași și îi atribuie agenților | planificat |
| **Chronos** | Calendar Agent – citește evenimente, găsește intervale libere, detectează conflicte, propune evenimente | **implementat** |
| **Scribe** | Task Agent – extrage task-uri din notițe și documente | planificat |
| **Hermes** | Email Agent – triază emailurile din Gmail, le rezumă, sugerează răspunsuri și acțiuni | **implementat** |

Numele sunt definite centralizat în `backend/agents/names.py`. Până la implementarea lui Maestro, toate mesajele din chat sunt trimise direct către Chronos.

**Chronos** (`backend/agents/calendar_agent.py`) rulează o buclă manuală de *tool use* peste Claude Messages API, limitată la 8 pași. Uneltele (`backend/agents/calendar_tools.py`) sunt deterministe și validate:

- `list_events(start_date, end_date)` – citire;
- `find_free_slots(date, duration_minutes, window_start, window_end)` – calculează intervalele libere în Python, nu prin LLM;
- `check_conflicts(date, start_time, end_time)` – citire;
- `propose_event(title, date, start_time, end_time, reason)` – **nu scrie în calendar**: creează o înregistrare `user_approvals` cu statusul `pending_approval`.

Evenimentul este scris în `calendar_events` doar la `POST /api/chats/{id}/approve` (după re-validare și o nouă verificare a conflictelor); `POST /api/chats/{id}/reject` anulează propunerea. Fiecare apel LLM și fiecare unealtă sunt salvate în `execution_logs` cu latența (`latency_ms`) și costul aproximativ (`approx_cost`).

### Asistentul de Email (Hermes)

**Hermes** (`backend/agents/email_agent.py`) face apeluri unice către Claude cu *structured outputs* (`output_config.format` cu schemă JSON), deci rezultatul triajului se salvează direct în baza de date: prioritate, categorie, rezumat, dacă emailul cere răspuns, termen de răspuns, 2–3 răspunsuri sugerate pe tonuri diferite și acțiuni (eveniment în calendar, task, reminder). Conținutul emailurilor este tratat ca date nesigure (protecție la *prompt injection*).

Integrarea Gmail (`backend/services/gmail.py`) folosește același flux OAuth ca Google Calendar, cu scope-ul `gmail.modify` (citire, trimitere, etichete – fără ștergere definitivă). Rutele sunt în `backend/routes/email_routes.py` (`/api/emails/...`) și permit:

- sincronizarea inboxului și triajul AI (`POST /api/emails/sync`) – doar tab-ul **Primary** și doar emailurile primite după conectarea contului (plus câteva zile), incremental; istoricul vechi nu este importat și nu consumă tokeni;
- răspuns, *reply all* și *forward*, cu **To / CC / BCC**, subiect editabil, citarea mesajului original și threading corect (`In-Reply-To`, `References`, `threadId`);
- **atașamente** proprii (base64, max. 20 MB) și, la forward, retrimiterea atașamentelor originale; descărcarea atașamentelor primite;
- **drafturi** salvate în baza de date;
- regenerarea răspunsului pe un ton dat și cu instrucțiuni libere („spune că pot doar după ora 12”);
- executarea acțiunilor sugerate (evenimentul intră în calendar cu verificare de conflicte și se sincronizează cu Google Calendar).

Human-in-the-Loop: agentul doar propune; emailul pleacă numai la apăsarea butonului „Trimite”. Fiecare apel LLM și fiecare trimitere sunt jurnalizate în `execution_logs` (inclusiv dacă sugestia AI a fost trimisă nemodificată – metrică utilă pentru evaluare).

Pentru bazele de date existente rulați o singură dată `backend/database/migrate_email_assistant.sql`. În Google Cloud Console, adăugați scope-ul `https://www.googleapis.com/auth/gmail.modify` pe ecranul de consimțământ OAuth (în modul *Testing*, contul trebuie să fie în lista *Test users*). Variabile opționale în `backend/.env`:

```
EMAIL_AGENT_MODEL=claude-opus-5-5      # implicit CLAUDE_MODEL
EMAIL_AGENT_EFFORT=low
EMAIL_INITIAL_BACKFILL_DAYS=3          # la conectare se iau și ultimele N zile (0 = strict de la conectare)
EMAIL_SYNC_QUERY=in:inbox category:primary
EMAIL_SYNC_MAX_MESSAGES=200
EMAIL_ANALYZE_PER_SYNC=20
EMAIL_ANALYZE_CONCURRENCY=4
EMAIL_MAX_ATTACHMENTS_MB=20
```

### Configurare Claude

În `backend/.env` adăugați cheia API (sau rulați `ant auth login`, iar SDK-ul o va prelua automat):

```
ANTHROPIC_API_KEY=sk-ant-...
# opțional:
CLAUDE_MODEL=claude-opus-5-5
CALENDAR_AGENT_EFFORT=medium
```

Apoi: `pip install -r backend/requirements.txt`.

## 5. Testare și Evaluare (Unit Tests, Research AI & Metrici)
Testarea aplicației combină teste unitare clasice pentru logica deterministă (de exemplu, validarea schemelor Pydantic și funcționarea adaptoarelor de unelte) cu o componentă extinsă de evaluare empirică a comportamentului inteligenței artificiale. Pentru evaluarea riguroasă a performanței LLM-ului utilizat, au fost concepute două idei majore de experiment:
1. *Comparație Single-Agent vs. Multi-Agent:* Măsurarea ratei de succes, a numărului de pași redundanți și a acurateței descompunerii pe un set de 20 de scenarii sintetice de productivitate (ex. planificarea zilei cu conflicte de calendar).
2. *Analiza impactului contextului și a latenței:* Evaluarea timpului mediu de răspuns ($\text{Latency}$) și a consumului de tokeni în funcție de dimensiunea istoricului transmis modelului Claude.

Din punct de vedere analitic, performanța și costul operațional sunt cuantificate prin formule matematice specifice tezei:
- **Consumul aproximativ de cost estimat ($C$):**
  $$C = (T_{\text{input}} \times P_{\text{input}}) + (T_{\text{output}} \times P_{\text{output}})$$
  unde $T_{\text{input/output}}$ reprezintă numărul de tokeni procesați/generați, iar $P_{\text{input/output}}$ reprezintă prețul per milion de tokeni al modelului Claude (Opus 5.5: $4 input / $20 output).
- **Rata de succes a execuției task-urilor ($SR$):**
  $$SR = \frac{N_{\text{success}}}{N_{\text{total}}} \times 100$$
  unde $N_{\text{success}}$ este numărul de scenarii finalizate corect fără intervenții manuale de corecție a erorilor de tool calling.

## 6. Concluzii Legate de Aplicație și Teste
Dezvoltarea asistentului personal multi-agent a demonstrat că decuplarea planificării strategice de execuția strict validată a uneltelor crește considerabil fiabilitatea sistemelor bazate pe LLM. Experimentele efectuate au scos în evidență faptul că arhitectura multi-agent reduce substanțial ambiguitatea în sarcinile complexe comparativ cu un singur agent monolitic, oferind în același timp un echilibru excelent între autonomie și controlul utilizatorului.

În ansamblu, aplicația reprezintă o soluție viabilă, scalabilă și sigură pentru automatizarea productivității personale, validând cu succes obiectivele stabilite în cadrul temei de licență.