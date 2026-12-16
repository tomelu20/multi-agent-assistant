import React, { useState, useMemo, useEffect, useCallback, useRef } from 'react';
import { StyleSheet, Text, View, TextInput, TouchableOpacity, ScrollView, Platform, ActivityIndicator } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { api } from '../services/api';
import AgentAvatar from './AgentAvatar';

/*
 * Asistent Email (agentul Hermes).
 *
 * Cu `accessToken` -> mod conectat: Gmail + backend (/api/emails): sincronizare, triaj AI,
 * răspunsuri sugerate, compunere cu Reply / Reply all / Forward, To / CC / BCC, atașamente,
 * drafturi și acțiuni sugerate (eveniment în calendar, task, reminder).
 * Fără `accessToken` -> date demo, acțiunile sunt simulate local.
 *
 * Human-in-the-Loop: nimic nu se trimite și nimic nu intră în calendar fără apăsarea butonului.
 */

const GOOGLE_CLIENT_ID = '682446417323-24l2f06p3ojfq1uop8k63crnmb5503dv.apps.googleusercontent.com';
const GMAIL_SCOPE = 'https://www.googleapis.com/auth/gmail.modify';
const GSI_SCRIPT_ID = 'google-gsi-script';
const MAX_ATTACHMENTS_MB = 20;
const POLL_INTERVAL_MS = 30_000;
const DEFAULT_TONES = ['Formal', 'Scurt', 'Amical', 'Refuz politicos'];

const MOCK_EMAILS = [
    {
        id: 'em-1',
        from: { name: 'Prof. Andrei Popescu', email: 'andrei.popescu@univ.ro' },
        subject: 'Programare susținere preliminară licență',
        body: 'Bună ziua,\n\nVă rog să îmi confirmați până vineri dacă puteți participa la susținerea preliminară a lucrării de licență, programată joi, 18 decembrie, ora 10:00, sala C201.\n\nDe asemenea, vă rog să aduceți o versiune printată a capitolului 3.\n\nCu stimă,\nAndrei Popescu',
        received_at: 'Azi, 09:14',
        priority: 'urgent',
        category: 'Facultate',
        status: 'needs_reply',
        ai_summary: 'Profesorul cere confirmarea participării la preliminarul de joi, 18.12, ora 10:00 (C201), până vineri, și o versiune printată a capitolului 3.',
        importance_reason: 'Termen limită explicit (vineri) · expeditor din lista de contacte importante',
        suggested_replies: [
            { id: 'r1', tone: 'Formal', text: 'Bună ziua, domnule profesor,\n\nVă confirm participarea la susținerea preliminară de joi, 18 decembrie, ora 10:00, în sala C201. Voi aduce o versiune printată a capitolului 3.\n\nVă mulțumesc,\nMihai' },
            { id: 'r2', tone: 'Scurt', text: 'Bună ziua,\n\nConfirm prezența joi, 18.12, ora 10:00 (C201), cu capitolul 3 printat.\n\nMulțumesc,\nMihai' },
            { id: 'r3', tone: 'Cere amânare', text: 'Bună ziua, domnule profesor,\n\nVă mulțumesc pentru programare. Din păcate, joi la ora 10:00 am o suprapunere. Ar fi posibil să susțin preliminarul în aceeași zi, după ora 12:00, sau vineri dimineață?\n\nCu stimă,\nMihai' },
        ],
        suggested_actions: [
            { id: 'a1', type: 'calendar', label: 'Adaugă „Preliminar licență” joi 18.12, 10:00' },
            { id: 'a2', type: 'task', label: 'Task: printează capitolul 3' },
        ],
    },
    {
        id: 'em-2',
        from: { name: 'Elena Ionescu (HR)', email: 'elena.ionescu@techcorp.ro' },
        subject: 'Ofertă internship – documente necesare',
        body: 'Salut Mihai,\n\nNe bucurăm să îți trimitem oferta pentru internship. Te rugăm să ne trimiți CV-ul actualizat și o copie după carnetul de student până la data de 20 decembrie.\n\nDacă ai întrebări, sunt disponibilă.\n\nO zi bună,\nElena',
        received_at: 'Ieri, 16:42',
        priority: 'high',
        category: 'Carieră',
        status: 'needs_reply',
        ai_summary: 'Ofertă de internship primită. Trebuie trimise CV-ul actualizat și copia carnetului de student până pe 20.12.',
        importance_reason: 'Ofertă de muncă · documente cerute cu termen',
        suggested_replies: [
            { id: 'r1', tone: 'Formal', text: 'Bună ziua, doamna Ionescu,\n\nVă mulțumesc pentru ofertă! Vă voi trimite CV-ul actualizat și copia carnetului de student până pe 20 decembrie.\n\nCu stimă,\nMihai' },
            { id: 'r2', tone: 'Amical', text: 'Salut Elena,\n\nMulțumesc frumos pentru ofertă, mă bucur foarte mult! Îți trimit documentele în zilele următoare, înainte de 20 decembrie.\n\nO zi bună,\nMihai' },
        ],
        suggested_actions: [
            { id: 'a1', type: 'task', label: 'Task: trimite CV + carnet student (până pe 20.12)' },
            { id: 'a2', type: 'reminder', label: 'Reminder pe 19.12 dacă nu e trimis' },
        ],
    },
    {
        id: 'em-3',
        from: { name: 'Echipa proiect PAW', email: 'echipa.paw@stud.univ.ro' },
        subject: 'Re: Împărțirea sarcinilor pentru demo',
        body: 'Salut,\n\nAm împărțit sarcinile: tu te ocupi de partea de backend și de prezentare. Poți confirma că e ok până mâine seară?\n\nMersi!',
        received_at: 'Ieri, 11:05',
        priority: 'normal',
        category: 'Proiecte',
        status: 'needs_reply',
        ai_summary: 'Colegii ți-au atribuit backend-ul și prezentarea pentru demo; așteaptă confirmarea până mâine seară.',
        importance_reason: 'Ți se cere o confirmare explicită',
        suggested_replies: [
            { id: 'r1', tone: 'Amical', text: 'Salut,\n\nE ok pentru mine, mă ocup de backend și de prezentare. Vă țin la curent cu progresul.\n\nMersi!' },
            { id: 'r2', tone: 'Scurt', text: 'Confirm, preiau backend-ul și prezentarea.' },
        ],
        suggested_actions: [
            { id: 'a1', type: 'task', label: 'Task: backend demo PAW' },
        ],
    },
    {
        id: 'em-4',
        from: { name: 'Secretariat Facultate', email: 'secretariat@univ.ro' },
        subject: 'Depunere cerere tema licență',
        body: 'Vă reamintim că termenul de depunere a cererii pentru tema de licență a fost 10 decembrie.',
        received_at: '10 dec.',
        priority: 'high',
        category: 'Facultate',
        status: 'replied',
        ai_summary: 'Reamintire termen cerere temă licență (10.12). Ai răspuns deja.',
        importance_reason: 'Expeditor instituțional · termen administrativ',
        suggested_replies: [],
        suggested_actions: [],
    },
];

const PRIORITY_META = {
    urgent: { label: 'URGENT', color: '#f87171', bg: 'rgba(248, 113, 113, 0.12)' },
    high: { label: 'IMPORTANT', color: '#f59e0b', bg: 'rgba(245, 158, 11, 0.12)' },
    normal: { label: 'NORMAL', color: '#94a3b8', bg: 'rgba(148, 163, 184, 0.12)' },
    low: { label: 'SCĂZUTĂ', color: '#64748b', bg: 'rgba(100, 116, 139, 0.12)' },
};

const ACTION_ICONS = {
    calendar: 'calendar-outline',
    task: 'checkbox-outline',
    reminder: 'alarm-outline',
};

const FILTERS = [
    { id: 'needs_reply', label: 'Necesită răspuns' },
    { id: 'urgent', label: 'Urgente' },
    { id: 'done', label: 'Rezolvate' },
    { id: 'ALL', label: 'Toate' },
];

const MODES = [
    { id: 'reply', label: 'Răspunde', icon: 'arrow-undo-outline' },
    { id: 'reply_all', label: 'Răspunde tuturor', icon: 'arrow-undo-circle-outline' },
    { id: 'forward', label: 'Redirecționează', icon: 'arrow-redo-outline' },
];

// ---------- helpers ----------

const splitAddresses = (text) => (text || '').split(/[,;\s]+/).map((a) => a.trim()).filter(Boolean);
const joinAddresses = (list) => (list || []).join(', ');
const isValidEmail = (a) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(a);

const formatSize = (bytes) => {
    if (!bytes && bytes !== 0) return '';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

const formatReceived = (value) => {
    if (!value) return '';
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return value; // datele demo sunt deja formatate
    const now = new Date();
    const hm = d.toLocaleTimeString('ro-RO', { hour: '2-digit', minute: '2-digit' });
    const yesterday = new Date(now);
    yesterday.setDate(now.getDate() - 1);
    if (d.toDateString() === now.toDateString()) return `Azi, ${hm}`;
    if (d.toDateString() === yesterday.toDateString()) return `Ieri, ${hm}`;
    return d.toLocaleDateString('ro-RO', { day: 'numeric', month: 'short' });
};

const readFileAsBase64 = (file) => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
});

// Datele demo primesc aceeași formă ca răspunsul backend-ului.
const demoDetail = (em) => ({
    ...em,
    attachments: em.attachments || [],
    drafts: [],
    sent: [],
    suggested_actions: (em.suggested_actions || []).map((a) => ({ status: 'suggested', payload: {}, ...a })),
    reply_defaults: {
        reply: { to: [em.from.email], cc: [], subject: `Re: ${em.subject}` },
        reply_all: { to: [em.from.email], cc: [], subject: `Re: ${em.subject}` },
        forward: { to: [], cc: [], subject: `Fwd: ${em.subject}` },
    },
});

const emptyComposer = () => ({
    mode: 'reply', to: '', cc: '', bcc: '', subject: '', body: '',
    showCc: false, showBcc: false, quoteOriginal: true, includeOriginalAttachments: false,
    newAttachments: [], keptAttachments: [], draftId: null, suggestionId: null,
});

const errorText = (err, fallback) => (err instanceof Error ? err.message : fallback);

export default function EmailAssistant({ accessToken }) {
    const isLive = Boolean(accessToken);

    // cont + listă
    const [account, setAccount] = useState(null);
    const [demoEmails, setDemoEmails] = useState(MOCK_EMAILS);
    const [liveEmails, setLiveEmails] = useState([]);
    const [stats, setStats] = useState(null);
    const [filter, setFilter] = useState('needs_reply');
    const [searchQuery, setSearchQuery] = useState('');
    const [loadingList, setLoadingList] = useState(false);
    const [syncing, setSyncing] = useState(false);

    // detalii + compunere
    // În modul demo primul email e selectat de la început; în modul conectat utilizatorul alege.
    const [selectedId, setSelectedId] = useState(isLive ? null : MOCK_EMAILS[0].id);
    const [detail, setDetail] = useState(() => (isLive ? null : demoDetail(MOCK_EMAILS[0])));
    const [loadingDetail, setLoadingDetail] = useState(false);
    const [composer, setComposer] = useState(() => {
        if (isLive) return emptyComposer();
        const first = MOCK_EMAILS[0];
        return { ...emptyComposer(), to: first.from.email, subject: `Re: ${first.subject}`, body: first.suggested_replies[0].text, suggestionId: first.suggested_replies[0].id };
    });
    const [instructions, setInstructions] = useState('');
    const [busy, setBusy] = useState('');
    const [feedback, setFeedback] = useState('');
    const fileInputRef = useRef(null);
    const feedbackTimer = useRef(null);

    const connected = isLive && Boolean(account?.connected);

    const showFeedback = useCallback((msg) => {
        setFeedback(msg);
        clearTimeout(feedbackTimer.current);
        feedbackTimer.current = setTimeout(() => setFeedback(''), 3500);
    }, []);

    // ---------- încărcare ----------

    useEffect(() => {
        if (!isLive || Platform.OS !== 'web' || typeof document === 'undefined') return;
        if (!document.getElementById(GSI_SCRIPT_ID)) {
            const script = document.createElement('script');
            script.id = GSI_SCRIPT_ID;
            script.src = 'https://accounts.google.com/gsi/client';
            script.async = true;
            script.defer = true;
            document.body.appendChild(script);
        }
    }, [isLive]);

    useEffect(() => {
        if (!isLive) return;
        api.getEmailAccount(accessToken)
            .then(setAccount)
            .catch((err) => showFeedback(errorText(err, 'Starea contului de email nu a putut fi verificată.')));
    }, [isLive, accessToken, showFeedback]);

    const loadList = useCallback(async () => {
        if (!connected) return;
        setLoadingList(true);
        try {
            const [list, st] = await Promise.all([
                api.getEmails(accessToken, { filter, q: searchQuery.trim() }),
                api.getEmailStats(accessToken),
            ]);
            setLiveEmails(list.items || []);
            setStats(st);
        } catch (err) {
            showFeedback(errorText(err, 'Emailurile nu au putut fi încărcate.'));
        } finally {
            setLoadingList(false);
        }
    }, [connected, accessToken, filter, searchQuery, showFeedback]);

    useEffect(() => {
        const t = setTimeout(loadList, searchQuery ? 300 : 0); // debounce la căutare
        return () => clearTimeout(t);
    }, [loadList, searchQuery]);

    // Actualizare automată: backend-ul sincronizează Gmail în fundal (la 2 minute), iar pagina
    // reîncarcă lista din baza de date la 30 de secunde, fără spinner, doar cât timp tab-ul e vizibil.
    const knownIdsRef = useRef(new Set());
    useEffect(() => {
        knownIdsRef.current = new Set(liveEmails.map((e) => e.id));
    }, [liveEmails]);

    useEffect(() => {
        if (!connected) return undefined;
        const tick = async () => {
            if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
            try {
                const [list, st, acc] = await Promise.all([
                    api.getEmails(accessToken, { filter, q: searchQuery.trim() }),
                    api.getEmailStats(accessToken),
                    api.getEmailAccount(accessToken),
                ]);
                const items = list.items || [];
                const newCount = items.filter((e) => !knownIdsRef.current.has(e.id)).length;
                setLiveEmails(items);
                setStats(st);
                setAccount(acc);
                if (newCount > 0) showFeedback(newCount === 1 ? 'Un email nou.' : `${newCount} emailuri noi.`);
            } catch (_) {
                // silențios: următoarea încercare peste 30 de secunde
            }
        };
        const id = setInterval(tick, POLL_INTERVAL_MS);
        return () => clearInterval(id);
    }, [connected, accessToken, filter, searchQuery, showFeedback]);

    // ---------- listă (demo: filtrată local) ----------

    const emailList = useMemo(() => {
        if (isLive) return liveEmails;
        const q = searchQuery.trim().toLowerCase();
        return demoEmails.filter((em) => {
            const matchesFilter =
                filter === 'ALL' ||
                (filter === 'needs_reply' && em.status === 'needs_reply') ||
                (filter === 'urgent' && em.priority === 'urgent') ||
                (filter === 'done' && em.status !== 'needs_reply');
            const matchesSearch = !q || [em.subject, em.from?.name, em.body].some((v) => v?.toLowerCase().includes(q));
            return matchesFilter && matchesSearch;
        });
    }, [isLive, liveEmails, demoEmails, filter, searchQuery]);

    const kpis = useMemo(() => {
        if (isLive) {
            return { important: stats?.important ?? 0, needsReply: stats?.needs_reply ?? 0, drafts: stats?.drafts_ai ?? 0, replied: stats?.replied ?? 0 };
        }
        return {
            important: demoEmails.filter((e) => e.priority !== 'normal').length,
            needsReply: demoEmails.filter((e) => e.status === 'needs_reply').length,
            drafts: demoEmails.reduce((acc, e) => acc + (e.status === 'needs_reply' ? (e.suggested_replies?.length || 0) : 0), 0),
            replied: demoEmails.filter((e) => e.status === 'replied').length,
        };
    }, [isLive, stats, demoEmails]);

    // ---------- selecție ----------

    const resetComposer = (d, mode = 'reply') => {
        const first = d?.suggested_replies?.[0];
        const defaults = d?.reply_defaults?.[mode] || {};
        setComposer({
            ...emptyComposer(),
            mode,
            to: joinAddresses(defaults.to),
            cc: joinAddresses(defaults.cc),
            showCc: (defaults.cc || []).length > 0,
            subject: defaults.subject || '',
            body: first?.text || '',
            suggestionId: first?.id || null,
        });
        setInstructions('');
    };

    const applyDetail = (d, { keepComposer = false } = {}) => {
        setDetail(d);
        if (!keepComposer) resetComposer(d);
        if (isLive) {
            setLiveEmails((prev) => prev.map((e) => (e.id === d.id
                ? { ...e, status: d.status, is_read: d.is_read, priority: d.priority, category: d.category, ai_summary: d.ai_summary, suggested_replies_count: (d.suggested_replies || []).length }
                : e)));
        }
    };

    const selectEmail = async (em) => {
        setSelectedId(em.id);
        if (!isLive) {
            applyDetail(demoDetail(em));
            return;
        }
        setLoadingDetail(true);
        try {
            let d = await api.getEmail(accessToken, em.id);
            if (!d.is_read) d = await api.updateEmail(accessToken, em.id, { is_read: true });
            applyDetail(d);
        } catch (err) {
            showFeedback(errorText(err, 'Emailul nu a putut fi deschis.'));
        } finally {
            setLoadingDetail(false);
        }
    };

    // ---------- cont Gmail ----------

    const handleConnectGmail = () => {
        if (Platform.OS !== 'web') {
            showFeedback('Conectarea Gmail este disponibilă momentan doar din versiunea web.');
            return;
        }
        const oauth2 = typeof window !== 'undefined' ? window.google?.accounts?.oauth2 : null;
        if (!oauth2) {
            showFeedback('SDK-ul Google se încarcă. Mai încearcă o dată în câteva secunde.');
            return;
        }
        oauth2.initCodeClient({
            client_id: GOOGLE_CLIENT_ID,
            scope: GMAIL_SCOPE,
            ux_mode: 'popup',
            error_callback: () => showFeedback('Fereastra Google a fost închisă înainte de conectare.'),
            callback: async (response) => {
                if (response.error || !response.code) {
                    showFeedback('Conectarea la Gmail a fost anulată.');
                    return;
                }
                setSyncing(true);
                try {
                    setAccount(await api.connectEmailAccount(accessToken, response.code));
                    const res = await api.syncEmails(accessToken);
                    setAccount(res);
                    showFeedback(`Gmail conectat. ${res.fetched} emailuri noi, ${res.analyzed} analizate.`);
                } catch (err) {
                    showFeedback(errorText(err, 'Gmail nu a putut fi conectat.'));
                } finally {
                    setSyncing(false);
                }
            },
        }).requestCode();
    };

    const handleRefresh = async () => {
        if (!isLive) {
            showFeedback('Mod demo: autentifică-te în aplicație pentru a sincroniza Gmail.');
            return;
        }
        if (!connected) {
            handleConnectGmail();
            return;
        }
        setSyncing(true);
        try {
            const res = await api.syncEmails(accessToken);
            setAccount(res);
            const rest = res.remaining_to_analyze ? ` Mai sunt ${res.remaining_to_analyze} de analizat (apasă din nou).` : '';
            const failed = res.analysis_failed ? ` ${res.analysis_failed} analize au eșuat.` : '';
            showFeedback(`${res.fetched} emailuri noi, ${res.analyzed} analizate de AI.${failed}${rest}`);
            await loadList();
        } catch (err) {
            showFeedback(errorText(err, 'Sincronizarea a eșuat.'));
        } finally {
            setSyncing(false);
        }
    };

    const handleDisconnect = async () => {
        try {
            setAccount(await api.disconnectEmailAccount(accessToken));
            setLiveEmails([]);
            setDetail(null);
            setSelectedId(null);
            showFeedback('Gmail a fost deconectat. Emailurile au fost șterse din aplicație (nu și din Gmail).');
        } catch (err) {
            showFeedback(errorText(err, 'Deconectarea a eșuat.'));
        }
    };

    // ---------- compunere ----------

    const updateComposer = (changes) => setComposer((prev) => ({ ...prev, ...changes }));

    const changeMode = (mode) => {
        const defaults = detail?.reply_defaults?.[mode] || {};
        updateComposer({
            mode,
            to: joinAddresses(defaults.to),
            cc: joinAddresses(defaults.cc),
            showCc: composer.showCc || (defaults.cc || []).length > 0,
            subject: defaults.subject || composer.subject,
            includeOriginalAttachments: mode === 'forward' && (detail?.attachments || []).length > 0,
        });
    };

    const pickReply = (reply) => updateComposer({ body: reply.text, suggestionId: reply.id });

    const loadDraft = (draft) => {
        setComposer({
            ...emptyComposer(),
            mode: draft.mode,
            to: joinAddresses(draft.to),
            cc: joinAddresses(draft.cc),
            bcc: joinAddresses(draft.bcc),
            showCc: draft.cc.length > 0,
            showBcc: draft.bcc.length > 0,
            subject: draft.subject,
            body: draft.body,
            includeOriginalAttachments: draft.include_original_attachments,
            keptAttachments: draft.attachments,
            draftId: draft.id,
        });
        showFeedback('Draft încărcat.');
    };

    const attachmentsTotal = composer.newAttachments.reduce((a, f) => a + f.size, 0)
        + composer.keptAttachments.reduce((a, f) => a + (f.size_bytes || 0), 0);

    const handlePickFiles = () => {
        if (Platform.OS !== 'web') {
            showFeedback('Atașarea fișierelor este disponibilă momentan doar din versiunea web.');
            return;
        }
        if (fileInputRef.current) {
            fileInputRef.current.value = '';
            fileInputRef.current.click();
        }
    };

    const handleFilesSelected = async (event) => {
        const files = Array.from(event?.target?.files || []);
        if (!files.length) return;
        const added = [];
        let total = attachmentsTotal;
        for (const file of files) {
            total += file.size;
            if (total > MAX_ATTACHMENTS_MB * 1024 * 1024) {
                showFeedback(`Limita totală este de ${MAX_ATTACHMENTS_MB} MB – „${file.name}” nu a fost adăugat.`);
                break;
            }
            try {
                added.push({
                    key: `${file.name}-${file.size}-${Date.now()}`,
                    filename: file.name,
                    mime_type: file.type || 'application/octet-stream',
                    size: file.size,
                    content_base64: await readFileAsBase64(file),
                });
            } catch (_) {
                showFeedback(`Fișierul „${file.name}” nu a putut fi citit.`);
            }
        }
        setComposer((prev) => ({ ...prev, newAttachments: [...prev.newAttachments, ...added] }));
    };

    const removeNewAttachment = (key) => setComposer((prev) => ({ ...prev, newAttachments: prev.newAttachments.filter((f) => f.key !== key) }));
    const removeKeptAttachment = (id) => setComposer((prev) => ({ ...prev, keptAttachments: prev.keptAttachments.filter((f) => f.id !== id) }));

    const buildPayload = () => ({
        mode: composer.mode,
        to: splitAddresses(composer.to),
        cc: splitAddresses(composer.cc),
        bcc: splitAddresses(composer.bcc),
        subject: composer.subject,
        body: composer.body,
        quote_original: composer.quoteOriginal,
        include_original_attachments: composer.includeOriginalAttachments,
        attachments: composer.newAttachments.map(({ filename, mime_type, content_base64 }) => ({ filename, mime_type, content_base64 })),
        keep_attachment_ids: composer.keptAttachments.map((a) => a.id),
        suggestion_id: composer.suggestionId,
        draft_id: composer.draftId,
    });

    const invalidAddresses = useMemo(
        () => [composer.to, composer.cc, composer.bcc].flatMap(splitAddresses).filter((a) => !isValidEmail(a)),
        [composer.to, composer.cc, composer.bcc],
    );
    const hasRecipients = [composer.to, composer.cc, composer.bcc].some((v) => splitAddresses(v).length > 0);
    const canSend = Boolean(detail) && Boolean(composer.body.trim()) && hasRecipients && invalidAddresses.length === 0 && !busy;

    const handleSend = async () => {
        if (!canSend) return;
        if (!isLive) {
            if (composer.mode !== 'forward') {
                setDemoEmails((prev) => prev.map((e) => (e.id === detail.id ? { ...e, status: 'replied' } : e)));
                setDetail((d) => ({ ...d, status: 'replied' }));
            }
            showFeedback('Mesaj marcat ca trimis (demo).');
            return;
        }
        setBusy('send');
        try {
            const res = await api.sendEmail(accessToken, detail.id, buildPayload());
            applyDetail(res.email);
            showFeedback(composer.mode === 'forward' ? 'Email redirecționat.' : 'Răspuns trimis.');
            loadList();
        } catch (err) {
            showFeedback(errorText(err, 'Emailul nu a putut fi trimis.'));
        } finally {
            setBusy('');
        }
    };

    const handleSaveDraft = async () => {
        if (!isLive) {
            showFeedback('Drafturile se salvează doar în modul conectat.');
            return;
        }
        if (invalidAddresses.length) {
            showFeedback(`Adrese invalide: ${invalidAddresses.join(', ')}`);
            return;
        }
        setBusy('draft');
        try {
            const draft = await api.saveEmailDraft(accessToken, detail.id, buildPayload());
            updateComposer({ draftId: draft.id, keptAttachments: draft.attachments, newAttachments: [] });
            setDetail((d) => ({ ...d, drafts: [draft, ...(d.drafts || []).filter((x) => x.id !== draft.id)] }));
            showFeedback('Draft salvat.');
        } catch (err) {
            showFeedback(errorText(err, 'Draftul nu a putut fi salvat.'));
        } finally {
            setBusy('');
        }
    };

    const handleDeleteDraft = async (draftId) => {
        try {
            await api.deleteEmailDraft(accessToken, draftId);
            setDetail((d) => ({ ...d, drafts: (d.drafts || []).filter((x) => x.id !== draftId) }));
            if (composer.draftId === draftId) updateComposer({ draftId: null, keptAttachments: [] });
            showFeedback('Draft șters.');
        } catch (err) {
            showFeedback(errorText(err, 'Draftul nu a putut fi șters.'));
        }
    };

    const currentTone = () => detail?.suggested_replies?.find((r) => r.id === composer.suggestionId)?.tone?.replace(' (personalizat)', '') || 'Formal';

    const handleRegenerate = async (tone) => {
        if (!detail) return;
        if (!isLive) {
            showFeedback('Regenerarea este disponibilă după conectarea agentului.');
            return;
        }
        setBusy('regenerate');
        try {
            const reply = await api.generateEmailReply(accessToken, detail.id, { tone: tone || currentTone(), instructions, mode: composer.mode });
            setDetail((d) => ({ ...d, suggested_replies: [...(d.suggested_replies || []), reply] }));
            updateComposer({ body: reply.text, suggestionId: reply.id });
            showFeedback('Răspuns nou generat.');
        } catch (err) {
            showFeedback(errorText(err, 'Răspunsul nu a putut fi generat.'));
        } finally {
            setBusy('');
        }
    };

    const handleCopy = async () => {
        try {
            if (typeof navigator !== 'undefined' && navigator.clipboard) {
                await navigator.clipboard.writeText(composer.body);
                showFeedback('Răspuns copiat în clipboard.');
            }
        } catch (_) {
            showFeedback('Nu s-a putut copia textul.');
        }
    };

    const setStatus = async (status, message) => {
        if (!detail) return;
        if (!isLive) {
            setDemoEmails((prev) => prev.map((e) => (e.id === detail.id ? { ...e, status } : e)));
            setDetail((d) => ({ ...d, status }));
            showFeedback(message);
            return;
        }
        try {
            applyDetail(await api.updateEmail(accessToken, detail.id, { status }), { keepComposer: true });
            showFeedback(message);
            loadList();
        } catch (err) {
            showFeedback(errorText(err, 'Emailul nu a putut fi actualizat.'));
        }
    };

    const handleReanalyze = async () => {
        if (!isLive || !detail) return;
        setBusy('analyze');
        try {
            applyDetail(await api.reanalyzeEmail(accessToken, detail.id));
            showFeedback('Email re-analizat.');
        } catch (err) {
            showFeedback(errorText(err, 'Analiza a eșuat.'));
        } finally {
            setBusy('');
        }
    };

    const handleDownload = async (att) => {
        if (!isLive || Platform.OS !== 'web') return;
        try {
            const blob = await api.downloadEmailAttachment(accessToken, detail.id, att.id);
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = att.filename;
            a.click();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
        } catch (err) {
            showFeedback(errorText(err, 'Atașamentul nu a putut fi descărcat.'));
        }
    };

    const handleAction = async (action, execute = true) => {
        if (!detail) return;
        if (!isLive) {
            setDetail((d) => ({ ...d, suggested_actions: d.suggested_actions.map((a) => (a.id === action.id ? { ...a, status: execute ? 'done' : 'dismissed' } : a)) }));
            showFeedback(execute ? 'Acțiune marcată (demo).' : 'Acțiune respinsă (demo).');
            return;
        }
        setBusy(`action:${action.id}`);
        try {
            if (execute) {
                const res = await api.executeEmailAction(accessToken, detail.id, action.id);
                applyDetail(res.email, { keepComposer: true });
                const google = res.google_calendar === 'synced' ? ' (sincronizat și în Google Calendar)' : '';
                showFeedback(action.type === 'calendar' ? `Eveniment adăugat în calendar${google}.` : 'Acțiune acceptată.');
            } else {
                applyDetail(await api.dismissEmailAction(accessToken, detail.id, action.id), { keepComposer: true });
            }
        } catch (err) {
            showFeedback(errorText(err, 'Acțiunea nu a putut fi executată.'));
        } finally {
            setBusy('');
        }
    };

    // ---------- UI ----------

    const statusBadge = isLive
        ? (connected
            ? { on: true, text: `Hermes conectat · ${account.email_address}` }
            : { on: false, text: account ? 'Gmail neconectat' : 'Se verifică...' })
        : { on: false, text: 'Agent neconectat · date demo' };

    const renderAddressRow = (label, field, extra = null) => (
        <View style={styles.addrRow}>
            <Text style={styles.addrLabel}>{label}</Text>
            <TextInput
                style={styles.addrInput}
                value={composer[field]}
                onChangeText={(v) => updateComposer({ [field]: v })}
                placeholder="adresa@exemplu.ro, ..."
                placeholderTextColor="#475569"
                autoCapitalize="none"
                keyboardType="email-address"
            />
            {extra}
        </View>
    );

    const renderComposer = () => {
        const replies = detail.suggested_replies || [];
        return (
            <View style={{ gap: 8 }}>
                <Text style={styles.sectionLabel}>COMPUNE</Text>
                <View style={styles.toneRow}>
                    {MODES.map((m) => (
                        <TouchableOpacity key={m.id} style={[styles.toneChip, composer.mode === m.id && styles.toneChipActive]} onPress={() => changeMode(m.id)}>
                            <View style={styles.inlineRow}>
                                <Ionicons name={m.icon} size={13} color={composer.mode === m.id ? '#818cf8' : '#94a3b8'} />
                                <Text style={[styles.toneText, composer.mode === m.id && styles.toneTextActive]}>{m.label}</Text>
                            </View>
                        </TouchableOpacity>
                    ))}
                </View>

                <View style={styles.addrBox}>
                    {renderAddressRow('Către', 'to', (
                        <View style={styles.inlineRow}>
                            {!composer.showCc && <TouchableOpacity onPress={() => updateComposer({ showCc: true })}><Text style={styles.linkText}>CC</Text></TouchableOpacity>}
                            {!composer.showBcc && <TouchableOpacity onPress={() => updateComposer({ showBcc: true })}><Text style={styles.linkText}>BCC</Text></TouchableOpacity>}
                        </View>
                    ))}
                    {composer.showCc && renderAddressRow('CC', 'cc')}
                    {composer.showBcc && renderAddressRow('BCC', 'bcc')}
                    <View style={[styles.addrRow, { borderBottomWidth: 0 }]}>
                        <Text style={styles.addrLabel}>Subiect</Text>
                        <TextInput style={styles.addrInput} value={composer.subject} onChangeText={(v) => updateComposer({ subject: v })} placeholderTextColor="#475569" />
                    </View>
                </View>
                {invalidAddresses.length > 0 && <Text style={styles.errorText}>Adrese invalide: {invalidAddresses.join(', ')}</Text>}

                {replies.length > 0 && (
                    <View style={styles.toneRow}>
                        {replies.map((r) => (
                            <TouchableOpacity key={r.id} style={[styles.toneChip, composer.suggestionId === r.id && styles.toneChipActive]} onPress={() => pickReply(r)}>
                                <View style={styles.inlineRow}>
                                    <Ionicons name="sparkles" size={11} color={composer.suggestionId === r.id ? '#818cf8' : '#64748b'} />
                                    <Text style={[styles.toneText, composer.suggestionId === r.id && styles.toneTextActive]}>{r.tone}</Text>
                                </View>
                            </TouchableOpacity>
                        ))}
                    </View>
                )}

                <TextInput
                    style={styles.draftInput}
                    value={composer.body}
                    onChangeText={(v) => updateComposer({ body: v })}
                    multiline
                    placeholder={composer.mode === 'forward' ? 'Adaugă un mesaj...' : 'Scrie sau editează răspunsul...'}
                    placeholderTextColor="#64748b"
                />

                {/* Regenerare cu instrucțiuni */}
                <View style={styles.instructionsRow}>
                    <Ionicons name="sparkles-outline" size={14} color="#818cf8" />
                    <TextInput
                        style={styles.instructionsInput}
                        value={instructions}
                        onChangeText={setInstructions}
                        placeholder="Instrucțiuni pentru AI (ex. „spune că pot doar după ora 12”)"
                        placeholderTextColor="#64748b"
                        onSubmitEditing={() => handleRegenerate()}
                    />
                    {DEFAULT_TONES.map((t) => (
                        <TouchableOpacity key={t} style={styles.miniChip} onPress={() => handleRegenerate(t)} disabled={busy === 'regenerate'}>
                            <Text style={styles.miniChipText}>{t}</Text>
                        </TouchableOpacity>
                    ))}
                </View>

                {/* Atașamente */}
                <View style={styles.attachRow}>
                    {composer.keptAttachments.map((a) => (
                        <View key={a.id} style={styles.fileChip}>
                            <Ionicons name="document-attach-outline" size={13} color="#cbd5e1" />
                            <Text style={styles.fileChipText} numberOfLines={1}>{a.filename} · {formatSize(a.size_bytes)}</Text>
                            <TouchableOpacity onPress={() => removeKeptAttachment(a.id)}><Ionicons name="close" size={13} color="#94a3b8" /></TouchableOpacity>
                        </View>
                    ))}
                    {composer.newAttachments.map((a) => (
                        <View key={a.key} style={styles.fileChip}>
                            <Ionicons name="document-attach-outline" size={13} color="#cbd5e1" />
                            <Text style={styles.fileChipText} numberOfLines={1}>{a.filename} · {formatSize(a.size)}</Text>
                            <TouchableOpacity onPress={() => removeNewAttachment(a.key)}><Ionicons name="close" size={13} color="#94a3b8" /></TouchableOpacity>
                        </View>
                    ))}
                    <TouchableOpacity style={styles.secondaryBtn} onPress={handlePickFiles}>
                        <Ionicons name="attach" size={14} color="#cbd5e1" />
                        <Text style={styles.secondaryBtnText}>Atașează fișiere</Text>
                    </TouchableOpacity>
                </View>

                <View style={styles.optionsRow}>
                    {composer.mode !== 'forward' && (
                        <TouchableOpacity style={styles.checkRow} onPress={() => updateComposer({ quoteOriginal: !composer.quoteOriginal })}>
                            <Ionicons name={composer.quoteOriginal ? 'checkbox' : 'square-outline'} size={15} color="#818cf8" />
                            <Text style={styles.checkText}>Citează mesajul original</Text>
                        </TouchableOpacity>
                    )}
                    {composer.mode === 'forward' && (detail.attachments || []).length > 0 && (
                        <TouchableOpacity style={styles.checkRow} onPress={() => updateComposer({ includeOriginalAttachments: !composer.includeOriginalAttachments })}>
                            <Ionicons name={composer.includeOriginalAttachments ? 'checkbox' : 'square-outline'} size={15} color="#818cf8" />
                            <Text style={styles.checkText}>Include atașamentele originale ({detail.attachments.length})</Text>
                        </TouchableOpacity>
                    )}
                </View>

                <View style={styles.actionRow}>
                    <TouchableOpacity style={styles.secondaryBtn} onPress={() => handleRegenerate()} disabled={busy === 'regenerate'}>
                        {busy === 'regenerate' ? <ActivityIndicator size="small" color="#cbd5e1" /> : <Ionicons name="refresh" size={14} color="#cbd5e1" />}
                        <Text style={styles.secondaryBtnText}>Regenerează</Text>
                    </TouchableOpacity>
                    <TouchableOpacity style={styles.secondaryBtn} onPress={handleCopy}>
                        <Ionicons name="copy-outline" size={14} color="#cbd5e1" />
                        <Text style={styles.secondaryBtnText}>Copiază</Text>
                    </TouchableOpacity>
                    <TouchableOpacity style={styles.secondaryBtn} onPress={handleSaveDraft} disabled={busy === 'draft'}>
                        <Ionicons name="save-outline" size={14} color="#cbd5e1" />
                        <Text style={styles.secondaryBtnText}>{composer.draftId ? 'Actualizează draft' : 'Salvează draft'}</Text>
                    </TouchableOpacity>
                    {detail.status === 'needs_reply' && (
                        <TouchableOpacity style={styles.secondaryBtn} onPress={() => setStatus('ignored', 'Email ignorat.')}>
                            <Ionicons name="eye-off-outline" size={14} color="#cbd5e1" />
                            <Text style={styles.secondaryBtnText}>Ignoră</Text>
                        </TouchableOpacity>
                    )}
                    <TouchableOpacity style={[styles.primaryBtn, !canSend && { opacity: 0.5 }]} onPress={handleSend} disabled={!canSend}>
                        {busy === 'send' ? <ActivityIndicator size="small" color="#fff" /> : <Ionicons name="send" size={14} color="#fff" />}
                        <Text style={styles.primaryBtnText}>{composer.mode === 'forward' ? 'Redirecționează' : 'Trimite răspuns'}</Text>
                    </TouchableOpacity>
                </View>
            </View>
        );
    };

    const renderDetail = () => {
        if (loadingDetail || !detail) {
            return (
                <View style={styles.emptyList}>
                    {loadingDetail ? <ActivityIndicator color="#818cf8" /> : <Ionicons name="mail-outline" size={32} color="#475569" />}
                    {!loadingDetail && <Text style={styles.emptyText}>Selectează un email pentru a vedea rezumatul și răspunsurile sugerate.</Text>}
                </View>
            );
        }
        const done = !['needs_reply', 'new'].includes(detail.status);
        return (
            <ScrollView contentContainerStyle={{ gap: 14, paddingBottom: 60 }} showsVerticalScrollIndicator={false}>
                <View style={styles.emailHeader}>
                    <View style={styles.avatar}>
                        <Text style={styles.avatarText}>{(detail.from?.name || '?').charAt(0)}</Text>
                    </View>
                    <View style={{ flex: 1 }}>
                        <Text style={styles.detailSubject}>{detail.subject}</Text>
                        <Text style={styles.detailFrom}>
                            {detail.from?.name} · {detail.from?.email} · {formatReceived(detail.received_at)}
                        </Text>
                        {(detail.cc || []).length > 0 && (
                            <Text style={styles.detailFrom}>CC: {detail.cc.map((c) => c.email).join(', ')}</Text>
                        )}
                    </View>
                    {isLive && (
                        <View style={styles.inlineRow}>
                            <TouchableOpacity onPress={handleReanalyze} disabled={busy === 'analyze'}>
                                {busy === 'analyze' ? <ActivityIndicator size="small" color="#94a3b8" /> : <Ionicons name="sparkles-outline" size={17} color="#94a3b8" />}
                            </TouchableOpacity>
                            <TouchableOpacity onPress={() => setStatus('archived', 'Email arhivat (și în Gmail).')}>
                                <Ionicons name="archive-outline" size={17} color="#94a3b8" />
                            </TouchableOpacity>
                        </View>
                    )}
                </View>

                <View style={styles.aiBox}>
                    <View style={styles.sectionHeader}>
                        <AgentAvatar agent="email" size={22} />
                        <Text style={styles.sectionLabel}>REZUMAT AI · HERMES</Text>
                    </View>
                    <Text style={styles.aiText}>
                        {detail.ai_summary || (detail.analysis_error ? `Analiza a eșuat: ${detail.analysis_error}` : 'Emailul nu a fost încă analizat.')}
                    </Text>
                    {detail.importance_reason ? <Text style={styles.reasonText}>De ce e important: {detail.importance_reason}</Text> : null}
                    {detail.reply_deadline ? <Text style={styles.reasonText}>Răspuns așteptat până la: {detail.reply_deadline}</Text> : null}
                </View>

                <View>
                    <Text style={styles.sectionLabel}>EMAIL ORIGINAL</Text>
                    <View style={styles.bodyBox}>
                        <Text style={styles.bodyText}>{detail.body}</Text>
                    </View>
                    {(detail.attachments || []).length > 0 && (
                        <View style={[styles.attachRow, { marginTop: 8 }]}>
                            {detail.attachments.map((a) => (
                                <TouchableOpacity key={a.id} style={styles.fileChip} onPress={() => handleDownload(a)}>
                                    <Ionicons name="download-outline" size={13} color="#cbd5e1" />
                                    <Text style={styles.fileChipText} numberOfLines={1}>{a.filename} · {formatSize(a.size_bytes)}</Text>
                                </TouchableOpacity>
                            ))}
                        </View>
                    )}
                </View>

                {(detail.drafts || []).length > 0 && (
                    <View style={{ gap: 6 }}>
                        <Text style={styles.sectionLabel}>DRAFTURI SALVATE</Text>
                        {detail.drafts.map((d) => (
                            <View key={d.id} style={styles.suggestedAction}>
                                <Ionicons name="document-text-outline" size={16} color="#818cf8" />
                                <Text style={styles.suggestedActionText} numberOfLines={1}>{d.subject} · {d.body.slice(0, 60)}</Text>
                                <TouchableOpacity onPress={() => loadDraft(d)}><Text style={styles.linkText}>Continuă</Text></TouchableOpacity>
                                <TouchableOpacity onPress={() => handleDeleteDraft(d.id)}><Ionicons name="trash-outline" size={15} color="#94a3b8" /></TouchableOpacity>
                            </View>
                        ))}
                    </View>
                )}

                {done && composer.mode !== 'forward' ? (
                    <View style={styles.doneBox}>
                        <Ionicons name="checkmark-circle" size={16} color="#34d399" />
                        <Text style={[styles.doneText, { flex: 1 }]}>
                            {detail.status === 'ignored' ? 'Email ignorat – nu necesită răspuns.'
                                : detail.status === 'replied' ? 'Ai răspuns deja la acest email.'
                                    : detail.status === 'archived' ? 'Email arhivat.'
                                        : 'Nu necesită răspuns.'}
                        </Text>
                        <TouchableOpacity onPress={() => setStatus('needs_reply', 'Marcat ca „necesită răspuns”.')}>
                            <Text style={styles.linkText}>Răspunde oricum</Text>
                        </TouchableOpacity>
                        <TouchableOpacity onPress={() => changeMode('forward')}>
                            <Text style={styles.linkText}>Redirecționează</Text>
                        </TouchableOpacity>
                    </View>
                ) : renderComposer()}

                {(detail.sent || []).length > 0 && (
                    <View style={{ gap: 6 }}>
                        <Text style={styles.sectionLabel}>ISTORIC TRIMITERI</Text>
                        {detail.sent.map((o) => (
                            <View key={o.id} style={styles.suggestedAction}>
                                <Ionicons name={o.status === 'sent' ? 'checkmark-done' : 'alert-circle-outline'} size={16} color={o.status === 'sent' ? '#34d399' : '#f87171'} />
                                <Text style={styles.suggestedActionText} numberOfLines={2}>
                                    {o.mode === 'forward' ? 'Redirecționat' : 'Răspuns'} către {[...o.to, ...o.cc].join(', ')}
                                    {o.bcc.length ? ` (+${o.bcc.length} BCC)` : ''}{o.attachments.length ? ` · ${o.attachments.length} atașamente` : ''}
                                    {o.status === 'failed' ? ` · eșuat: ${o.error}` : ` · ${formatReceived(o.sent_at)}`}
                                </Text>
                            </View>
                        ))}
                    </View>
                )}

                {(detail.suggested_actions || []).length > 0 && (
                    <View style={{ gap: 8 }}>
                        <Text style={styles.sectionLabel}>ALTE ACȚIUNI SUGERATE</Text>
                        {detail.suggested_actions.map((a) => {
                            const finished = a.status === 'done' || a.status === 'dismissed';
                            return (
                                <View key={a.id} style={[styles.suggestedAction, finished && { opacity: 0.6 }]}>
                                    <Ionicons name={ACTION_ICONS[a.type] || 'flash-outline'} size={16} color="#818cf8" />
                                    <Text style={[styles.suggestedActionText, a.status === 'dismissed' && { textDecorationLine: 'line-through' }]}>
                                        {a.label}{a.status === 'failed' && a.result?.error ? ` – ${a.result.error}` : ''}
                                    </Text>
                                    {finished ? (
                                        <Ionicons name={a.status === 'done' ? 'checkmark' : 'close'} size={16} color={a.status === 'done' ? '#34d399' : '#94a3b8'} />
                                    ) : busy === `action:${a.id}` ? (
                                        <ActivityIndicator size="small" color="#818cf8" />
                                    ) : (
                                        <View style={styles.inlineRow}>
                                            <TouchableOpacity onPress={() => handleAction(a, true)}>
                                                <Ionicons name="add-circle-outline" size={18} color="#34d399" />
                                            </TouchableOpacity>
                                            <TouchableOpacity onPress={() => handleAction(a, false)}>
                                                <Ionicons name="close-circle-outline" size={18} color="#94a3b8" />
                                            </TouchableOpacity>
                                        </View>
                                    )}
                                </View>
                            );
                        })}
                    </View>
                )}
            </ScrollView>
        );
    };

    const toast = feedback ? (
        <View style={styles.toast}>
            <Text style={styles.toastText}>{feedback}</Text>
        </View>
    ) : null;

    return (
        <View style={styles.container}>
            {Platform.OS === 'web' && (
                <input ref={fileInputRef} type="file" multiple style={{ display: 'none' }} onChange={handleFilesSelected} />
            )}

            {/* Header + KPI */}
            <View style={styles.topBar}>
                <View style={styles.headerLeft}>
                    <AgentAvatar agent="email" size={48} active={statusBadge.on} dimmed={!statusBadge.on && isLive} />
                    <View style={{ flexShrink: 1 }}>
                    <View style={styles.titleRow}>
                        <Text style={styles.pageTitle}>Asistent Email</Text>
                        <View style={[styles.statusBadge, statusBadge.on ? styles.statusBadgeOn : styles.statusBadgeOff]}>
                            <View style={[styles.statusDot, { backgroundColor: statusBadge.on ? '#22c55e' : '#f59e0b' }]} />
                            <Text style={[styles.statusBadgeText, { color: statusBadge.on ? '#22c55e' : '#f59e0b' }]}>{statusBadge.text}</Text>
                        </View>
                        {connected && (
                            <TouchableOpacity onPress={handleDisconnect}>
                                <Ionicons name="log-out-outline" size={16} color="#64748b" />
                            </TouchableOpacity>
                        )}
                    </View>
                    <Text style={styles.pageSub}>
                        Email-urile importante, rezumate de AI, cu răspunsuri sugerate pe care le poți edita și trimite.
                        {connected && account.sync_since
                            ? ` Inbox Primary, de la ${new Date(account.sync_since).toLocaleDateString('ro-RO', { day: 'numeric', month: 'short' })} încoace.`
                            : ''}
                    </Text>
                    </View>
                </View>

                <View style={styles.kpiRow}>
                    <View style={styles.kpiCard}>
                        <Text style={styles.kpiLabel}>Importante</Text>
                        <Text style={styles.kpiValue}>{kpis.important}</Text>
                    </View>
                    <View style={styles.kpiCard}>
                        <Text style={styles.kpiLabel}>De răspuns</Text>
                        <Text style={[styles.kpiValue, { color: '#f59e0b' }]}>{kpis.needsReply}</Text>
                    </View>
                    <View style={styles.kpiCard}>
                        <Text style={styles.kpiLabel}>Drafturi AI</Text>
                        <Text style={[styles.kpiValue, { color: '#818cf8' }]}>{kpis.drafts}</Text>
                    </View>
                    <View style={styles.kpiCard}>
                        <Text style={styles.kpiLabel}>Rezolvate</Text>
                        <Text style={[styles.kpiValue, { color: '#34d399' }]}>{kpis.replied}</Text>
                    </View>
                    <TouchableOpacity style={styles.refreshBtn} onPress={handleRefresh} disabled={syncing}>
                        {syncing ? <ActivityIndicator size="small" color="#818cf8" /> : <Ionicons name="refresh" size={16} color="#818cf8" />}
                    </TouchableOpacity>
                </View>
            </View>

            {isLive && account && !account.connected ? (
                <View style={[styles.listPanel, styles.connectCard]}>
                    <AgentAvatar agent="email" size={88} active />
                    <Text style={styles.detailSubject}>Conectează-ți contul Gmail</Text>
                    <Text style={[styles.emptyText, { maxWidth: 460 }]}>
                        Hermes citește emailurile noi din inbox (tab-ul Primary, fără spam sau promoții), le rezumă
                        și îți propune răspunsuri. Istoricul vechi nu este importat. Nimic nu este trimis fără confirmarea ta.
                    </Text>
                    {!account.configured && <Text style={styles.errorText}>Serverul nu are configurat GOOGLE_CLIENT_SECRET.</Text>}
                    <TouchableOpacity style={styles.primaryBtn} onPress={handleConnectGmail} disabled={syncing || !account.configured}>
                        {syncing ? <ActivityIndicator size="small" color="#fff" /> : <Ionicons name="logo-google" size={14} color="#fff" />}
                        <Text style={styles.primaryBtnText}>Conectează Gmail</Text>
                    </TouchableOpacity>
                    {toast}
                </View>
            ) : (
                <View style={styles.mainSplit}>
                    {/* Lista email-uri */}
                    <View style={styles.listPanel}>
                        <View style={styles.searchBox}>
                            <Ionicons name="search" size={15} color="#64748b" />
                            <TextInput
                                style={styles.searchInput}
                                placeholder="Caută după expeditor, subiect sau conținut..."
                                placeholderTextColor="#64748b"
                                value={searchQuery}
                                onChangeText={setSearchQuery}
                            />
                        </View>

                        <View style={styles.pills}>
                            {FILTERS.map((f) => (
                                <TouchableOpacity
                                    key={f.id}
                                    style={[styles.pillBtn, filter === f.id && styles.pillBtnActive]}
                                    onPress={() => setFilter(f.id)}
                                >
                                    <Text style={[styles.pillText, filter === f.id && styles.pillTextActive]}>{f.label}</Text>
                                </TouchableOpacity>
                            ))}
                        </View>

                        <ScrollView contentContainerStyle={styles.listScroll} showsVerticalScrollIndicator={false}>
                            {loadingList && emailList.length === 0 ? (
                                <View style={styles.emptyList}><ActivityIndicator color="#818cf8" /></View>
                            ) : emailList.length === 0 ? (
                                <View style={styles.emptyList}>
                                    <Ionicons name="mail-open-outline" size={28} color="#475569" />
                                    <Text style={styles.emptyText}>
                                        {connected && !account.last_synced_at ? 'Emailurile noi apar automat (sau apasă ↻).' : 'Niciun email în această categorie.'}
                                    </Text>
                                </View>
                            ) : (
                                emailList.map((em) => {
                                    const isSelected = em.id === selectedId;
                                    const prio = PRIORITY_META[em.priority] || PRIORITY_META.normal;
                                    const isDone = em.status !== 'needs_reply' && em.status !== 'new';
                                    const replyCount = em.suggested_replies_count ?? em.suggested_replies?.length ?? 0;
                                    return (
                                        <TouchableOpacity
                                            key={em.id}
                                            style={[styles.emailCard, isSelected && styles.emailCardSelected, isDone && { opacity: 0.6 }]}
                                            onPress={() => selectEmail(em)}
                                        >
                                            <View style={[styles.prioBar, { backgroundColor: prio.color }]} />
                                            <View style={{ flex: 1, gap: 4 }}>
                                                <View style={styles.rowBetween}>
                                                    <Text style={[styles.senderName, em.is_read === false && { color: '#fff' }]} numberOfLines={1}>
                                                        {em.is_read === false ? '● ' : ''}{em.from?.name}
                                                    </Text>
                                                    {em.has_attachments ? <Ionicons name="attach" size={13} color="#64748b" /> : null}
                                                    <Text style={styles.timeText}>{formatReceived(em.received_at)}</Text>
                                                </View>
                                                <Text style={styles.subject} numberOfLines={1}>{em.subject}</Text>
                                                <Text style={styles.snippet} numberOfLines={2}>{em.ai_summary || em.snippet || em.body}</Text>
                                                <View style={styles.tagRow}>
                                                    <View style={[styles.tag, { backgroundColor: prio.bg }]}>
                                                        <Text style={[styles.tagText, { color: prio.color }]}>{prio.label}</Text>
                                                    </View>
                                                    {em.category ? (
                                                        <View style={[styles.tag, styles.tagNeutral]}>
                                                            <Text style={[styles.tagText, { color: '#cbd5e1' }]}>{em.category}</Text>
                                                        </View>
                                                    ) : null}
                                                    {em.status === 'needs_reply' && replyCount > 0 && (
                                                        <View style={[styles.tag, { backgroundColor: 'rgba(99, 102, 241, 0.12)' }]}>
                                                            <Ionicons name="sparkles" size={10} color="#818cf8" />
                                                            <Text style={[styles.tagText, { color: '#818cf8' }]}>{replyCount} reply-uri</Text>
                                                        </View>
                                                    )}
                                                    {em.status === 'replied' && (
                                                        <View style={[styles.tag, { backgroundColor: 'rgba(52, 211, 153, 0.12)' }]}>
                                                            <Text style={[styles.tagText, { color: '#34d399' }]}>RĂSPUNS TRIMIS</Text>
                                                        </View>
                                                    )}
                                                    {em.status === 'ignored' && (
                                                        <View style={[styles.tag, styles.tagNeutral]}>
                                                            <Text style={[styles.tagText, { color: '#94a3b8' }]}>IGNORAT</Text>
                                                        </View>
                                                    )}
                                                    {em.analyzed === false && (
                                                        <View style={[styles.tag, styles.tagNeutral]}>
                                                            <Text style={[styles.tagText, { color: '#94a3b8' }]}>NEANALIZAT</Text>
                                                        </View>
                                                    )}
                                                </View>
                                            </View>
                                        </TouchableOpacity>
                                    );
                                })
                            )}
                        </ScrollView>
                    </View>

                    {/* Detalii + compunere */}
                    <View style={styles.detailPanel}>
                        {renderDetail()}
                        {toast}
                    </View>
                </View>
            )}
        </View>
    );
}


const styles = StyleSheet.create({
    container: { flex: 1, padding: 24, backgroundColor: '#0b1226', gap: 16 },
    topBar: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', backgroundColor: '#111a33', padding: 16, borderRadius: 16, borderWidth: 1, borderColor: '#1e2a4a', flexWrap: 'wrap', gap: 12 },
    titleRow: { flexDirection: 'row', alignItems: 'center', gap: 10, flexWrap: 'wrap' },
    pageTitle: { fontSize: 19, fontWeight: '700', color: '#f8fafc' },
    pageSub: { fontSize: 13, color: '#94a3b8', marginTop: 4 },
    statusBadge: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 10, paddingVertical: 4, borderRadius: 20, borderWidth: 1 },
    statusBadgeOn: { backgroundColor: 'rgba(34, 197, 94, 0.1)', borderColor: 'rgba(34, 197, 94, 0.3)' },
    statusBadgeOff: { backgroundColor: 'rgba(245, 158, 11, 0.1)', borderColor: 'rgba(245, 158, 11, 0.3)' },
    statusDot: { width: 7, height: 7, borderRadius: 4 },
    statusBadgeText: { fontSize: 11, fontWeight: '600' },

    kpiRow: { flexDirection: 'row', gap: 10, alignItems: 'center', flexWrap: 'wrap' },
    kpiCard: { backgroundColor: '#0b1226', borderWidth: 1, borderColor: '#1e2a4a', borderRadius: 12, paddingHorizontal: 14, paddingVertical: 8, minWidth: 96 },
    kpiLabel: { fontSize: 10, color: '#64748b', fontWeight: '600', textTransform: 'uppercase' },
    kpiValue: { fontSize: 16, fontWeight: '700', color: '#f8fafc', marginTop: 2 },
    refreshBtn: { width: 38, height: 38, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(99, 102, 241, 0.12)', borderWidth: 1, borderColor: 'rgba(99, 102, 241, 0.3)' },

    mainSplit: { flex: 1, flexDirection: 'row', gap: 16 },
    listPanel: { flex: 1, minWidth: 300, backgroundColor: '#111a33', borderRadius: 16, borderWidth: 1, borderColor: '#1e2a4a', padding: 16, gap: 12 },
    searchBox: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: '#0b1226', borderWidth: 1, borderColor: '#1e2a4a', borderRadius: 10, paddingHorizontal: 12, height: 38 },
    searchInput: { flex: 1, color: '#f8fafc', fontSize: 13 },
    pills: { flexDirection: 'row', flexWrap: 'wrap', backgroundColor: '#0b1226', borderRadius: 10, padding: 3, borderWidth: 1, borderColor: '#1e2a4a', alignSelf: 'flex-start' },
    pillBtn: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: 7 },
    pillBtnActive: { backgroundColor: '#4f46e5' },
    pillText: { fontSize: 12, color: '#94a3b8', fontWeight: '500' },
    pillTextActive: { color: '#fff', fontWeight: '600' },

    listScroll: { gap: 8, paddingTop: 2 },
    emailCard: { flexDirection: 'row', backgroundColor: '#0b1226', borderRadius: 12, borderWidth: 1, borderColor: '#1e2a4a', padding: 12, gap: 12 },
    emailCardSelected: { borderColor: '#818cf8', backgroundColor: 'rgba(99, 102, 241, 0.06)' },
    prioBar: { width: 4, borderRadius: 2 },
    rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
    senderName: { flex: 1, fontSize: 13, fontWeight: '700', color: '#f8fafc' },
    timeText: { fontSize: 11, color: '#64748b' },
    subject: { fontSize: 13, fontWeight: '600', color: '#cbd5e1' },
    snippet: { fontSize: 12, color: '#94a3b8', lineHeight: 17 },
    tagRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 2 },
    tag: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 8, paddingVertical: 2, borderRadius: 6 },
    tagNeutral: { backgroundColor: 'rgba(148, 163, 184, 0.1)' },
    tagText: { fontSize: 10, fontWeight: '700' },
    emptyList: { alignItems: 'center', justifyContent: 'center', gap: 8, paddingVertical: 40 },
    emptyText: { fontSize: 13, color: '#64748b', textAlign: 'center' },

    detailPanel: { flex: 1.4, minWidth: 340, backgroundColor: '#111a33', borderRadius: 16, borderWidth: 1, borderColor: '#1e2a4a', padding: 16, position: 'relative' },
    emailHeader: { flexDirection: 'row', alignItems: 'center', gap: 12, borderBottomWidth: 1, borderBottomColor: '#1e2a4a', paddingBottom: 12 },
    avatar: { width: 40, height: 40, borderRadius: 20, backgroundColor: 'rgba(99, 102, 241, 0.18)', alignItems: 'center', justifyContent: 'center' },
    avatarText: { fontSize: 16, fontWeight: '700', color: '#818cf8' },
    detailSubject: { fontSize: 15, fontWeight: '700', color: '#f8fafc' },
    detailFrom: { fontSize: 12, color: '#94a3b8', marginTop: 2 },

    aiBox: { backgroundColor: 'rgba(99, 102, 241, 0.06)', borderWidth: 1, borderColor: 'rgba(99, 102, 241, 0.25)', borderRadius: 12, padding: 12, gap: 6 },
    sectionHeader: { flexDirection: 'row', alignItems: 'center', gap: 6 },
    sectionLabel: { fontSize: 10, fontWeight: '700', color: '#64748b', letterSpacing: 0.6, marginBottom: 4 },
    aiText: { fontSize: 13, color: '#e2e8f0', lineHeight: 19 },
    reasonText: { fontSize: 11, color: '#94a3b8', fontStyle: 'italic' },
    bodyBox: { backgroundColor: '#0b1226', borderWidth: 1, borderColor: '#1e2a4a', borderRadius: 10, padding: 12 },
    bodyText: { fontSize: 13, color: '#cbd5e1', lineHeight: 19 },

    toneRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
    toneChip: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 20, backgroundColor: '#0b1226', borderWidth: 1, borderColor: '#1e2a4a' },
    toneChipActive: { backgroundColor: 'rgba(99, 102, 241, 0.15)', borderColor: '#818cf8' },
    toneText: { fontSize: 12, color: '#94a3b8', fontWeight: '500' },
    toneTextActive: { color: '#818cf8', fontWeight: '700' },
    draftInput: { minHeight: 150, backgroundColor: '#0b1226', borderWidth: 1, borderColor: '#1e2a4a', borderRadius: 10, padding: 12, color: '#f8fafc', fontSize: 13, lineHeight: 19, textAlignVertical: 'top' },
    actionRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, justifyContent: 'flex-end' },
    secondaryBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 10, backgroundColor: '#0b1226', borderWidth: 1, borderColor: '#1e2a4a' },
    secondaryBtnText: { fontSize: 12, color: '#cbd5e1', fontWeight: '600' },
    primaryBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 14, paddingVertical: 8, borderRadius: 10, backgroundColor: '#4f46e5' },
    primaryBtnText: { fontSize: 12, color: '#fff', fontWeight: '700' },

    doneBox: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: 'rgba(52, 211, 153, 0.08)', borderWidth: 1, borderColor: 'rgba(52, 211, 153, 0.25)', borderRadius: 10, padding: 12 },
    doneText: { fontSize: 13, color: '#a7f3d0' },

    suggestedAction: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: '#0b1226', borderWidth: 1, borderColor: '#1e2a4a', borderRadius: 10, padding: 10 },
    suggestedActionText: { flex: 1, fontSize: 13, color: '#e2e8f0' },

    toast: { position: 'absolute', bottom: 16, left: 16, right: 16, backgroundColor: '#1e293b', borderWidth: 1, borderColor: '#334155', borderRadius: 10, paddingVertical: 10, paddingHorizontal: 14 },
    toastText: { fontSize: 12, color: '#f8fafc', textAlign: 'center' },
    headerLeft: { flexDirection: 'row', alignItems: 'center', gap: 14, flexShrink: 1 },
    inlineRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
    linkText: { fontSize: 12, color: '#818cf8', fontWeight: '600', paddingHorizontal: 4 },
    errorText: { fontSize: 12, color: '#f87171' },
    connectCard: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, position: 'relative' },
    addrBox: { backgroundColor: '#0b1226', borderWidth: 1, borderColor: '#1e2a4a', borderRadius: 10, paddingHorizontal: 10 },
    addrRow: { flexDirection: 'row', alignItems: 'center', gap: 8, borderBottomWidth: 1, borderBottomColor: '#1e2a4a', minHeight: 36 },
    addrLabel: { width: 52, fontSize: 12, color: '#64748b', fontWeight: '600' },
    addrInput: { flex: 1, color: '#f8fafc', fontSize: 13, paddingVertical: 6 },
    instructionsRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6, backgroundColor: 'rgba(99, 102, 241, 0.06)', borderWidth: 1, borderColor: 'rgba(99, 102, 241, 0.25)', borderRadius: 10, paddingHorizontal: 10, paddingVertical: 6 },
    instructionsInput: { flex: 1, minWidth: 180, color: '#f8fafc', fontSize: 12, paddingVertical: 4 },
    miniChip: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 12, borderWidth: 1, borderColor: '#1e2a4a', backgroundColor: '#0b1226' },
    miniChipText: { fontSize: 11, color: '#94a3b8' },
    attachRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' },
    fileChip: { flexDirection: 'row', alignItems: 'center', gap: 6, maxWidth: 260, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8, backgroundColor: '#0b1226', borderWidth: 1, borderColor: '#1e2a4a' },
    fileChipText: { flexShrink: 1, fontSize: 12, color: '#cbd5e1' },
    optionsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 14 },
    checkRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
    checkText: { fontSize: 12, color: '#cbd5e1' },
});
