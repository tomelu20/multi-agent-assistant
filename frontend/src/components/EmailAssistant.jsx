import React, { useState, useMemo } from 'react';
import { StyleSheet, Text, View, TextInput, TouchableOpacity, ScrollView } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

/*
 * Asistent Email – DOAR FRONTEND (date demo).
 *
 * Când va exista agentul/backend-ul, componenta primește datele prin props:
 *   emails: [{
 *     id, from: { name, email }, subject, body, received_at,
 *     priority: 'urgent' | 'high' | 'normal',
 *     category: string,                     // ex. 'Facultate', 'Muncă'
 *     status: 'needs_reply' | 'replied' | 'ignored',
 *     ai_summary: string,                   // rezumat generat de model
 *     importance_reason: string,            // de ce a fost marcat important
 *     suggested_replies: [{ id, tone, text }],
 *     suggested_actions: [{ id, type: 'calendar' | 'task' | 'reminder', label }],
 *   }]
 *   agentConnected: boolean
 *   onSendReply(emailId, text), onRegenerate(emailId, tone), onIgnore(emailId),
 *   onAction(emailId, action), onRefresh()
 * Dacă lipsesc, se folosesc datele demo și se simulează local acțiunile.
 */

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
};

const ACTION_ICONS = {
    calendar: 'calendar-outline',
    task: 'checkbox-outline',
    reminder: 'alarm-outline',
};

const FILTERS = [
    { id: 'needs_reply', label: 'Necesită răspuns' },
    { id: 'urgent', label: 'Urgente' },
    { id: 'replied', label: 'Rezolvate' },
    { id: 'ALL', label: 'Toate' },
];

export default function EmailAssistant({
    emails,
    agentConnected = false,
    onSendReply,
    onRegenerate,
    onIgnore,
    onAction,
    onRefresh,
}) {
    const isDemo = !Array.isArray(emails);
    const [localEmails, setLocalEmails] = useState(MOCK_EMAILS);
    const emailList = isDemo ? localEmails : emails;

    const [filter, setFilter] = useState('needs_reply');
    const [searchQuery, setSearchQuery] = useState('');
    const [selectedId, setSelectedId] = useState(emailList[0]?.id || null);
    const [selectedReplyId, setSelectedReplyId] = useState(emailList[0]?.suggested_replies?.[0]?.id || null);
    const [draft, setDraft] = useState(emailList[0]?.suggested_replies?.[0]?.text || '');
    const [doneActions, setDoneActions] = useState({});
    const [feedback, setFeedback] = useState('');

    const filteredEmails = useMemo(() => {
        const q = searchQuery.trim().toLowerCase();
        return emailList.filter((em) => {
            const matchesFilter =
                filter === 'ALL' ||
                (filter === 'needs_reply' && em.status === 'needs_reply') ||
                (filter === 'urgent' && em.priority === 'urgent') ||
                (filter === 'replied' && em.status !== 'needs_reply');
            const matchesSearch =
                !q ||
                em.subject?.toLowerCase().includes(q) ||
                em.from?.name?.toLowerCase().includes(q) ||
                em.body?.toLowerCase().includes(q);
            return matchesFilter && matchesSearch;
        });
    }, [emailList, filter, searchQuery]);

    const stats = useMemo(() => ({
        important: emailList.filter((e) => e.priority !== 'normal').length,
        needsReply: emailList.filter((e) => e.status === 'needs_reply').length,
        drafts: emailList.reduce((acc, e) => acc + (e.status === 'needs_reply' ? (e.suggested_replies?.length || 0) : 0), 0),
        replied: emailList.filter((e) => e.status === 'replied').length,
    }), [emailList]);

    const selectedEmail = emailList.find((e) => e.id === selectedId) || null;

    const showFeedback = (msg) => {
        setFeedback(msg);
        setTimeout(() => setFeedback(''), 2500);
    };

    const selectEmail = (em) => {
        setSelectedId(em.id);
        const first = em.suggested_replies?.[0];
        setSelectedReplyId(first?.id || null);
        setDraft(first?.text || '');
    };

    const pickReply = (reply) => {
        setSelectedReplyId(reply.id);
        setDraft(reply.text);
    };

    const effectiveReplyId = selectedReplyId;
    const effectiveDraft = draft;

    const updateLocalStatus = (emailId, status) => {
        if (isDemo) {
            setLocalEmails((prev) => prev.map((e) => (e.id === emailId ? { ...e, status } : e)));
        }
    };

    const handleSend = () => {
        if (!selectedEmail || !effectiveDraft.trim()) return;
        if (onSendReply) onSendReply(selectedEmail.id, effectiveDraft);
        updateLocalStatus(selectedEmail.id, 'replied');
        showFeedback(isDemo ? 'Răspuns marcat ca trimis (demo).' : 'Răspuns trimis.');
    };

    const handleIgnore = () => {
        if (!selectedEmail) return;
        if (onIgnore) onIgnore(selectedEmail.id);
        updateLocalStatus(selectedEmail.id, 'ignored');
        showFeedback('Email ignorat.');
    };

    const handleRegenerate = () => {
        if (!selectedEmail) return;
        const tone = selectedEmail.suggested_replies?.find((r) => r.id === effectiveReplyId)?.tone;
        if (onRegenerate) {
            onRegenerate(selectedEmail.id, tone);
        } else {
            showFeedback('Regenerarea va fi disponibilă după conectarea agentului.');
        }
    };

    const handleCopy = async () => {
        try {
            if (typeof navigator !== 'undefined' && navigator.clipboard) {
                await navigator.clipboard.writeText(effectiveDraft);
                showFeedback('Răspuns copiat în clipboard.');
            }
        } catch (_) {
            showFeedback('Nu s-a putut copia textul.');
        }
    };

    const handleAction = (action) => {
        if (!selectedEmail) return;
        if (onAction) onAction(selectedEmail.id, action);
        setDoneActions((prev) => ({ ...prev, [`${selectedEmail.id}:${action.id}`]: true }));
        showFeedback(isDemo ? 'Acțiune marcată (demo).' : 'Acțiune trimisă agentului.');
    };

    return (
        <View style={styles.container}>
            {/* Header + KPI */}
            <View style={styles.topBar}>
                <View style={{ flexShrink: 1 }}>
                    <View style={styles.titleRow}>
                        <Text style={styles.pageTitle}>Asistent Email</Text>
                        <View style={[styles.statusBadge, agentConnected ? styles.statusBadgeOn : styles.statusBadgeOff]}>
                            <View style={[styles.statusDot, { backgroundColor: agentConnected ? '#22c55e' : '#f59e0b' }]} />
                            <Text style={[styles.statusBadgeText, { color: agentConnected ? '#22c55e' : '#f59e0b' }]}>
                                {agentConnected ? 'Agent conectat' : 'Agent neconectat · date demo'}
                            </Text>
                        </View>
                    </View>
                    <Text style={styles.pageSub}>
                        Email-urile importante, rezumate de AI, cu răspunsuri sugerate pe care le poți edita și trimite.
                    </Text>
                </View>

                <View style={styles.kpiRow}>
                    <View style={styles.kpiCard}>
                        <Text style={styles.kpiLabel}>Importante</Text>
                        <Text style={styles.kpiValue}>{stats.important}</Text>
                    </View>
                    <View style={styles.kpiCard}>
                        <Text style={styles.kpiLabel}>De răspuns</Text>
                        <Text style={[styles.kpiValue, { color: '#f59e0b' }]}>{stats.needsReply}</Text>
                    </View>
                    <View style={styles.kpiCard}>
                        <Text style={styles.kpiLabel}>Drafturi AI</Text>
                        <Text style={[styles.kpiValue, { color: '#818cf8' }]}>{stats.drafts}</Text>
                    </View>
                    <View style={styles.kpiCard}>
                        <Text style={styles.kpiLabel}>Rezolvate</Text>
                        <Text style={[styles.kpiValue, { color: '#34d399' }]}>{stats.replied}</Text>
                    </View>
                    <TouchableOpacity
                        style={styles.refreshBtn}
                        onPress={() => (onRefresh ? onRefresh() : showFeedback('Sincronizarea va fi disponibilă după conectarea agentului.'))}
                    >
                        <Ionicons name="refresh" size={16} color="#818cf8" />
                    </TouchableOpacity>
                </View>
            </View>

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
                        {filteredEmails.length === 0 ? (
                            <View style={styles.emptyList}>
                                <Ionicons name="mail-open-outline" size={28} color="#475569" />
                                <Text style={styles.emptyText}>Niciun email în această categorie.</Text>
                            </View>
                        ) : (
                            filteredEmails.map((em) => {
                                const isSelected = em.id === selectedId;
                                const prio = PRIORITY_META[em.priority] || PRIORITY_META.normal;
                                const isDone = em.status !== 'needs_reply';
                                return (
                                    <TouchableOpacity
                                        key={em.id}
                                        style={[styles.emailCard, isSelected && styles.emailCardSelected, isDone && { opacity: 0.6 }]}
                                        onPress={() => selectEmail(em)}
                                    >
                                        <View style={[styles.prioBar, { backgroundColor: prio.color }]} />
                                        <View style={{ flex: 1, gap: 4 }}>
                                            <View style={styles.rowBetween}>
                                                <Text style={styles.senderName} numberOfLines={1}>{em.from?.name}</Text>
                                                <Text style={styles.timeText}>{em.received_at}</Text>
                                            </View>
                                            <Text style={styles.subject} numberOfLines={1}>{em.subject}</Text>
                                            <Text style={styles.snippet} numberOfLines={2}>{em.ai_summary || em.body}</Text>
                                            <View style={styles.tagRow}>
                                                <View style={[styles.tag, { backgroundColor: prio.bg }]}>
                                                    <Text style={[styles.tagText, { color: prio.color }]}>{prio.label}</Text>
                                                </View>
                                                {em.category ? (
                                                    <View style={[styles.tag, styles.tagNeutral]}>
                                                        <Text style={[styles.tagText, { color: '#cbd5e1' }]}>{em.category}</Text>
                                                    </View>
                                                ) : null}
                                                {em.status === 'needs_reply' && em.suggested_replies?.length > 0 && (
                                                    <View style={[styles.tag, { backgroundColor: 'rgba(99, 102, 241, 0.12)' }]}>
                                                        <Ionicons name="sparkles" size={10} color="#818cf8" />
                                                        <Text style={[styles.tagText, { color: '#818cf8' }]}>
                                                            {em.suggested_replies.length} reply-uri
                                                        </Text>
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
                                            </View>
                                        </View>
                                    </TouchableOpacity>
                                );
                            })
                        )}
                    </ScrollView>
                </View>

                {/* Detalii + reply-uri sugerate */}
                <View style={styles.detailPanel}>
                    {selectedEmail ? (
                        <ScrollView contentContainerStyle={{ gap: 14 }} showsVerticalScrollIndicator={false}>
                            <View style={styles.emailHeader}>
                                <View style={styles.avatar}>
                                    <Text style={styles.avatarText}>{(selectedEmail.from?.name || '?').charAt(0)}</Text>
                                </View>
                                <View style={{ flex: 1 }}>
                                    <Text style={styles.detailSubject}>{selectedEmail.subject}</Text>
                                    <Text style={styles.detailFrom}>
                                        {selectedEmail.from?.name} · {selectedEmail.from?.email} · {selectedEmail.received_at}
                                    </Text>
                                </View>
                            </View>

                            <View style={styles.aiBox}>
                                <View style={styles.sectionHeader}>
                                    <Ionicons name="sparkles" size={14} color="#818cf8" />
                                    <Text style={styles.sectionLabel}>REZUMAT AI</Text>
                                </View>
                                <Text style={styles.aiText}>{selectedEmail.ai_summary}</Text>
                                {selectedEmail.importance_reason ? (
                                    <Text style={styles.reasonText}>De ce e important: {selectedEmail.importance_reason}</Text>
                                ) : null}
                            </View>

                            <View>
                                <Text style={styles.sectionLabel}>EMAIL ORIGINAL</Text>
                                <View style={styles.bodyBox}>
                                    <Text style={styles.bodyText}>{selectedEmail.body}</Text>
                                </View>
                            </View>

                            {selectedEmail.status === 'needs_reply' && selectedEmail.suggested_replies?.length > 0 ? (
                                <View style={{ gap: 8 }}>
                                    <Text style={styles.sectionLabel}>RĂSPUNSURI SUGERATE</Text>
                                    <View style={styles.toneRow}>
                                        {selectedEmail.suggested_replies.map((r) => (
                                            <TouchableOpacity
                                                key={r.id}
                                                style={[styles.toneChip, effectiveReplyId === r.id && styles.toneChipActive]}
                                                onPress={() => pickReply(r)}
                                            >
                                                <Text style={[styles.toneText, effectiveReplyId === r.id && styles.toneTextActive]}>{r.tone}</Text>
                                            </TouchableOpacity>
                                        ))}
                                    </View>
                                    <TextInput
                                        style={styles.draftInput}
                                        value={effectiveDraft}
                                        onChangeText={setDraft}
                                        multiline
                                        placeholder="Editează răspunsul..."
                                        placeholderTextColor="#64748b"
                                    />
                                    <View style={styles.actionRow}>
                                        <TouchableOpacity style={styles.secondaryBtn} onPress={handleRegenerate}>
                                            <Ionicons name="refresh" size={14} color="#cbd5e1" />
                                            <Text style={styles.secondaryBtnText}>Regenerează</Text>
                                        </TouchableOpacity>
                                        <TouchableOpacity style={styles.secondaryBtn} onPress={handleCopy}>
                                            <Ionicons name="copy-outline" size={14} color="#cbd5e1" />
                                            <Text style={styles.secondaryBtnText}>Copiază</Text>
                                        </TouchableOpacity>
                                        <TouchableOpacity style={styles.secondaryBtn} onPress={handleIgnore}>
                                            <Ionicons name="eye-off-outline" size={14} color="#cbd5e1" />
                                            <Text style={styles.secondaryBtnText}>Ignoră</Text>
                                        </TouchableOpacity>
                                        <TouchableOpacity
                                            style={[styles.primaryBtn, !effectiveDraft.trim() && { opacity: 0.5 }]}
                                            onPress={handleSend}
                                            disabled={!effectiveDraft.trim()}
                                        >
                                            <Ionicons name="send" size={14} color="#fff" />
                                            <Text style={styles.primaryBtnText}>Trimite răspuns</Text>
                                        </TouchableOpacity>
                                    </View>
                                </View>
                            ) : (
                                <View style={styles.doneBox}>
                                    <Ionicons name="checkmark-circle" size={16} color="#34d399" />
                                    <Text style={styles.doneText}>
                                        {selectedEmail.status === 'ignored' ? 'Email ignorat – nu necesită răspuns.' : 'Nu sunt răspunsuri în așteptare pentru acest email.'}
                                    </Text>
                                </View>
                            )}

                            {selectedEmail.suggested_actions?.length > 0 && (
                                <View style={{ gap: 8 }}>
                                    <Text style={styles.sectionLabel}>ALTE ACȚIUNI SUGERATE</Text>
                                    {selectedEmail.suggested_actions.map((a) => {
                                        const done = doneActions[`${selectedEmail.id}:${a.id}`];
                                        return (
                                            <TouchableOpacity
                                                key={a.id}
                                                style={[styles.suggestedAction, done && { opacity: 0.6 }]}
                                                onPress={() => !done && handleAction(a)}
                                                disabled={done}
                                            >
                                                <Ionicons name={ACTION_ICONS[a.type] || 'flash-outline'} size={16} color="#818cf8" />
                                                <Text style={styles.suggestedActionText}>{a.label}</Text>
                                                <Ionicons name={done ? 'checkmark' : 'add'} size={16} color={done ? '#34d399' : '#94a3b8'} />
                                            </TouchableOpacity>
                                        );
                                    })}
                                </View>
                            )}
                        </ScrollView>
                    ) : (
                        <View style={styles.emptyList}>
                            <Ionicons name="mail-outline" size={32} color="#475569" />
                            <Text style={styles.emptyText}>Selectează un email pentru a vedea rezumatul și răspunsurile sugerate.</Text>
                        </View>
                    )}

                    {feedback ? (
                        <View style={styles.toast}>
                            <Text style={styles.toastText}>{feedback}</Text>
                        </View>
                    ) : null}
                </View>
            </View>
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
});
