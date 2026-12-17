import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, Text, View, TextInput, TouchableOpacity, ScrollView, ActivityIndicator, useWindowDimensions } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import AgentAvatar from './AgentAvatar';
import { api } from '../services/api';

/*
 * Get My Project Done – agentul Maestro împarte un proiect în sesiuni de lucru până la deadline.
 * Planul e o ciornă: utilizatorul discută cu agentul („fără weekend”, „doar dimineața”...),
 * iar sesiunile ajung în calendar abia după „Aprobă planul”.
 */

const RO_DAYS = ['Duminică', 'Luni', 'Marți', 'Miercuri', 'Joi', 'Vineri', 'Sâmbătă'];
const RO_DAYS_SHORT = ['Dum', 'Lun', 'Mar', 'Mie', 'Joi', 'Vin', 'Sâm'];
const RO_MONTHS = ['ian', 'feb', 'mar', 'apr', 'mai', 'iun', 'iul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const SESSION_LENGTHS = [60, 90, 120, 180];
const QUICK_REPLIES = [
    { label: 'Fără weekend', text: 'Nu vreau să lucrez în weekend.' },
    { label: 'Sesiuni de 1h', text: 'Vreau sesiuni mai scurte, de maxim o oră.' },
    { label: 'Doar dimineața', text: 'Pune sesiunile doar dimineața, înainte de 12:00.' },
    { label: 'Termin cu 3 zile înainte', text: 'Termină cu 3 zile înainte de deadline, ca să am timp de revizuire.' },
    { label: 'Ritm mai intens', text: 'Lucrez mai intens: pune mai multe sesiuni pe săptămână.' },
];

const parseRo = (value) => {
    const [d, m, y] = String(value || '').split('-').map(Number);
    return new Date(y, (m || 1) - 1, d || 1);
};
const isoToRo = (iso) => {
    if (!iso) return '';
    const [y, m, d] = iso.split('-');
    return `${d}-${m}-${y}`;
};
const roToIso = (ro) => {
    if (!ro) return '';
    const [d, m, y] = ro.split('-');
    return `${y}-${m}-${d}`;
};
const minutesBetween = (start, end) => {
    const [sh, sm] = start.split(':').map(Number);
    const [eh, em] = end.split(':').map(Number);
    return (eh * 60 + em) - (sh * 60 + sm);
};
const daysUntil = (ro) => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    return Math.round((parseRo(ro) - today) / 86400000);
};
const fmtDay = (ro) => {
    const d = parseRo(ro);
    return `${RO_DAYS_SHORT[d.getDay()]}, ${d.getDate()} ${RO_MONTHS[d.getMonth()]}`;
};
const fmtHours = (h) => {
    const n = Number(h) || 0;
    return Number.isInteger(n) ? `${n}h` : `${n.toFixed(1)}h`;
};
const weekStart = (date) => {
    const d = new Date(date);
    const offset = (d.getDay() + 6) % 7; // luni = 0
    d.setDate(d.getDate() - offset);
    d.setHours(0, 0, 0, 0);
    return d;
};

const EMPTY_FORM = {
    title: '',
    description: '',
    deadline: '',
    estimated_hours: '',
    session_minutes: 120,
    window_start: '09:00',
    window_end: '20:00',
    weekends: true,
    notes: '',
};

const STATUS_META = {
    draft: { label: 'Ciornă – așteaptă aprobarea', color: '#f59e0b', bg: 'rgba(245, 158, 11, 0.12)' },
    approved: { label: 'Aprobat – în calendar', color: '#22c55e', bg: 'rgba(34, 197, 94, 0.12)' },
};

export default function ProjectPlanner({ accessToken, onOpenCalendar }) {
    const { width } = useWindowDimensions();
    const isNarrow = width < 1100;

    const [projects, setProjects] = useState([]);
    const [selectedId, setSelectedId] = useState(null);
    const [project, setProject] = useState(null);
    const [showForm, setShowForm] = useState(false);
    const [form, setForm] = useState(EMPTY_FORM);
    const [busy, setBusy] = useState(null); // 'create' | 'chat' | 'approve' | 'reopen' | 'delete' | 'load'
    const [error, setError] = useState('');
    const [input, setInput] = useState('');
    const [pendingUserText, setPendingUserText] = useState('');
    const [editingDeadline, setEditingDeadline] = useState(false);
    const chatScrollRef = useRef(null);

    const openProject = useCallback((id) => {
        setSelectedId(id);
        setShowForm(false);
        setError('');
        setEditingDeadline(false);
        if (!id || !accessToken) {
            setProject(null);
            return;
        }
        setBusy('load');
        api.getProject(accessToken, id)
            .then((data) => setProject(data))
            .catch((err) => setError(err.message))
            .finally(() => setBusy(null));
    }, [accessToken]);

    useEffect(() => {
        if (!accessToken) return undefined;
        let current = true;
        api.getProjects(accessToken)
            .then((list) => {
                if (!current) return;
                const items = Array.isArray(list) ? list : [];
                setProjects(items);
                if (items.length > 0) openProject(items[0].id);
                else setShowForm(true);
            })
            .catch((err) => { if (current) setError(err.message); });
        return () => { current = false; };
    }, [accessToken, openProject]);

    useEffect(() => {
        const t = setTimeout(() => chatScrollRef.current?.scrollToEnd?.({ animated: true }), 50);
        return () => clearTimeout(t);
    }, [project?.messages?.length, pendingUserText]);

    const applyProject = (data) => {
        setProject(data);
        setProjects((prev) => {
            const summary = {
                id: data.id, title: data.title, deadline: data.deadline, status: data.status,
                sessions_count: data.sessions_count, planned_hours: data.planned_hours, created_at: data.created_at,
            };
            const exists = prev.some((p) => p.id === data.id);
            return exists ? prev.map((p) => (p.id === data.id ? { ...p, ...summary } : p)) : [summary, ...prev];
        });
    };

    // ---------- actions ----------

    const handleCreate = async () => {
        setError('');
        if (!form.title.trim() || !form.description.trim() || !form.deadline) {
            setError('Completează titlul, descrierea și termenul limită.');
            return;
        }
        if (!/^\d{2}:\d{2}$/.test(form.window_start) || !/^\d{2}:\d{2}$/.test(form.window_end) || form.window_end <= form.window_start) {
            setError('Intervalul orar trebuie să fie de forma HH:MM – HH:MM, cu sfârșitul după început.');
            return;
        }
        setBusy('create');
        try {
            const data = await api.createProject(accessToken, {
                title: form.title.trim(),
                description: form.description.trim(),
                deadline: isoToRo(form.deadline),
                estimated_hours: form.estimated_hours ? Number(form.estimated_hours) : null,
                session_minutes: form.session_minutes,
                window_start: form.window_start,
                window_end: form.window_end,
                weekends: form.weekends,
                notes: form.notes.trim() || null,
            });
            applyProject(data);
            setSelectedId(data.id);
            setShowForm(false);
            setForm(EMPTY_FORM);
        } catch (err) {
            setError(err.message);
        } finally {
            setBusy(null);
        }
    };

    const handleSend = async (textOverride) => {
        const text = (textOverride ?? input).trim();
        if (!text || !project || busy) return;
        setError('');
        setInput('');
        setPendingUserText(text);
        setBusy('chat');
        try {
            const data = await api.sendProjectMessage(accessToken, project.id, text);
            applyProject(data);
        } catch (err) {
            setError(err.message);
            setInput(text);
        } finally {
            setPendingUserText('');
            setBusy(null);
        }
    };

    const handleApprove = async () => {
        if (!project?.plan?.sessions?.length) return;
        const ok = typeof window === 'undefined' || window.confirm(
            `Adaug ${project.plan.sessions.length} sesiuni în calendar pentru „${project.title}”?`
        );
        if (!ok) return;
        setBusy('approve');
        setError('');
        try {
            const data = await api.approveProjectPlan(accessToken, project.id);
            applyProject(data);
        } catch (err) {
            setError(err.message);
        } finally {
            setBusy(null);
        }
    };

    const handleReopen = async () => {
        const ok = typeof window === 'undefined' || window.confirm(
            'Sesiunile viitoare ale proiectului vor fi scoase din calendar, iar planul redevine ciornă. Continui?'
        );
        if (!ok) return;
        setBusy('reopen');
        try {
            applyProject(await api.reopenProject(accessToken, project.id));
        } catch (err) {
            setError(err.message);
        } finally {
            setBusy(null);
        }
    };

    const handleDelete = async () => {
        if (!project) return;
        let deleteEvents = false;
        if (typeof window !== 'undefined') {
            if (!window.confirm(`Ștergi proiectul „${project.title}”?`)) return;
            if (project.status === 'approved') {
                deleteEvents = window.confirm('Scot și sesiunile viitoare ale proiectului din calendar?\n(OK = da, Cancel = le păstrez)');
            }
        }
        setBusy('delete');
        try {
            await api.deleteProject(accessToken, project.id, deleteEvents);
            const remaining = projects.filter((p) => p.id !== project.id);
            setProjects(remaining);
            if (remaining.length) {
                openProject(remaining[0].id);
            } else {
                setProject(null);
                setSelectedId(null);
                setShowForm(true);
            }
        } catch (err) {
            setError(err.message);
        } finally {
            setBusy(null);
        }
    };

    const handleDeadlineChange = async (iso) => {
        setEditingDeadline(false);
        const ro = isoToRo(iso);
        if (!ro || ro === project.deadline) return;
        try {
            applyProject(await api.updateProject(accessToken, project.id, { deadline: ro }));
            await handleSend(`Am mutat termenul limită la ${ro}. Te rog regenerează planul.`);
        } catch (err) {
            setError(err.message);
        }
    };

    // ---------- derived ----------

    const planSessions = project?.plan?.sessions;
    const weeks = useMemo(() => {
        const sessions = planSessions || [];
        const groups = [];
        let currentKey = null;
        sessions.forEach((s) => {
            const ws = weekStart(parseRo(s.date));
            const key = ws.getTime();
            if (key !== currentKey) {
                const we = new Date(ws);
                we.setDate(we.getDate() + 6);
                groups.push({
                    key,
                    label: `${ws.getDate()} ${RO_MONTHS[ws.getMonth()]} – ${we.getDate()} ${RO_MONTHS[we.getMonth()]}`,
                    days: [],
                    minutes: 0,
                });
                currentKey = key;
            }
            const group = groups[groups.length - 1];
            let day = group.days.find((d) => d.date === s.date);
            if (!day) {
                day = { date: s.date, sessions: [] };
                group.days.push(day);
            }
            day.sessions.push(s);
            group.minutes += minutesBetween(s.start_time, s.end_time);
        });
        return groups;
    }, [planSessions]);

    const weekendSessions = useMemo(
        () => (planSessions || []).filter((s) => [0, 6].includes(parseRo(s.date).getDay())).length,
        [planSessions]
    );

    const chatDisabled = project?.status === 'approved';

    // ---------- render ----------

    const renderProjectList = () => (
        <View style={[styles.listPanel, isNarrow && styles.listPanelNarrow]}>
            <TouchableOpacity
                style={styles.newProjectBtn}
                onPress={() => { setShowForm(true); setSelectedId(null); setProject(null); setError(''); }}
            >
                <Ionicons name="rocket-outline" size={18} color="#fff" />
                <Text style={styles.newProjectText}>Proiect nou</Text>
            </TouchableOpacity>
            <Text style={styles.sectionLabel}>Proiectele tale</Text>
            <ScrollView contentContainerStyle={{ gap: 6 }} showsVerticalScrollIndicator={false}>
                {projects.length === 0 && (
                    <Text style={styles.mutedSmall}>Niciun proiect încă. Descrie-l pe primul și Maestro îți face planul.</Text>
                )}
                {projects.map((p) => {
                    const meta = STATUS_META[p.status] || STATUS_META.draft;
                    const left = daysUntil(p.deadline);
                    const active = p.id === selectedId && !showForm;
                    return (
                        <TouchableOpacity
                            key={p.id}
                            style={[styles.projectItem, active && styles.projectItemActive]}
                            onPress={() => openProject(p.id)}
                        >
                            <View style={[styles.statusDot, { backgroundColor: meta.color }]} />
                            <View style={{ flex: 1, gap: 2 }}>
                                <Text numberOfLines={1} style={[styles.projectItemTitle, active && { color: '#f8fafc' }]}>{p.title}</Text>
                                <Text style={styles.mutedSmall}>
                                    {p.deadline} · {left >= 0 ? `${left} zile rămase` : 'deadline depășit'}
                                </Text>
                            </View>
                            {p.sessions_count > 0 && <Text style={styles.countBadge}>{p.sessions_count}</Text>}
                        </TouchableOpacity>
                    );
                })}
            </ScrollView>
        </View>
    );

    const renderForm = () => (
        <ScrollView style={{ flex: 1 }} contentContainerStyle={styles.formWrap}>
            <View style={styles.hero}>
                <AgentAvatar agent="planner" size={64} active />
                <View style={{ flex: 1, gap: 4 }}>
                    <Text style={styles.heroTitle}>Get My Project Done</Text>
                    <Text style={styles.heroSub}>
                        Spune-i lui Maestro ce proiect ai și până când trebuie gata. Îți citește calendarul, împarte proiectul
                        în sesiuni de lucru și ți le propune. Nimic nu intră în calendar până nu aprobi tu planul.
                    </Text>
                </View>
            </View>

            <View style={styles.card}>
                <Text style={styles.fieldLabel}>Numele proiectului *</Text>
                <TextInput
                    style={styles.input}
                    placeholder="ex. Lucrarea de licență – capitolul 3"
                    placeholderTextColor="#64748b"
                    value={form.title}
                    onChangeText={(v) => setForm({ ...form, title: v })}
                    maxLength={200}
                />

                <Text style={styles.fieldLabel}>Ce presupune proiectul? *</Text>
                <TextInput
                    style={[styles.input, styles.textArea]}
                    placeholder="Descrie pașii, livrabilele, ce ai făcut deja, ce e mai greu... Cu cât dai mai multe detalii, cu atât planul e mai bun."
                    placeholderTextColor="#64748b"
                    value={form.description}
                    onChangeText={(v) => setForm({ ...form, description: v })}
                    multiline
                    maxLength={8000}
                />

                <View style={styles.row}>
                    <View style={styles.col}>
                        <Text style={styles.fieldLabel}>Termen limită *</Text>
                        <input
                            type="date"
                            value={form.deadline}
                            min={new Date().toISOString().slice(0, 10)}
                            onChange={(e) => setForm({ ...form, deadline: e.target.value })}
                            style={htmlInputStyle}
                        />
                    </View>
                    <View style={styles.col}>
                        <Text style={styles.fieldLabel}>Efort estimat (ore, opțional)</Text>
                        <TextInput
                            style={styles.input}
                            placeholder="lasă gol – estimează Maestro"
                            placeholderTextColor="#64748b"
                            keyboardType="numeric"
                            value={String(form.estimated_hours)}
                            onChangeText={(v) => setForm({ ...form, estimated_hours: v.replace(/[^0-9.]/g, '') })}
                        />
                    </View>
                </View>

                <Text style={styles.fieldLabel}>Durata preferată a unei sesiuni</Text>
                <View style={styles.chipRow}>
                    {SESSION_LENGTHS.map((m) => (
                        <TouchableOpacity
                            key={m}
                            style={[styles.chip, form.session_minutes === m && styles.chipActive]}
                            onPress={() => setForm({ ...form, session_minutes: m })}
                        >
                            <Text style={[styles.chipText, form.session_minutes === m && styles.chipTextActive]}>
                                {m < 60 ? `${m} min` : `${m / 60}h`.replace('.5h', 'h30')}
                            </Text>
                        </TouchableOpacity>
                    ))}
                </View>

                <View style={styles.row}>
                    <View style={styles.col}>
                        <Text style={styles.fieldLabel}>Lucrez între</Text>
                        <View style={styles.timeRow}>
                            <TextInput style={[styles.input, styles.timeInput]} value={form.window_start} maxLength={5}
                                       placeholder="09:00" placeholderTextColor="#64748b"
                                       onChangeText={(v) => setForm({ ...form, window_start: v })} />
                            <Text style={styles.timeDash}>–</Text>
                            <TextInput style={[styles.input, styles.timeInput]} value={form.window_end} maxLength={5}
                                       placeholder="20:00" placeholderTextColor="#64748b"
                                       onChangeText={(v) => setForm({ ...form, window_end: v })} />
                        </View>
                    </View>
                    <View style={styles.col}>
                        <Text style={styles.fieldLabel}>Weekend</Text>
                        <TouchableOpacity
                            style={[styles.toggle, form.weekends && styles.toggleOn]}
                            onPress={() => setForm({ ...form, weekends: !form.weekends })}
                        >
                            <Ionicons name={form.weekends ? 'checkbox' : 'square-outline'} size={18} color={form.weekends ? '#f59e0b' : '#64748b'} />
                            <Text style={styles.toggleText}>Pot lucra și în weekend</Text>
                        </TouchableOpacity>
                    </View>
                </View>

                <Text style={styles.fieldLabel}>Alte preferințe (opțional)</Text>
                <TextInput
                    style={styles.input}
                    placeholder="ex. miercurea am antrenament seara, prefer să încep cu partea de cercetare"
                    placeholderTextColor="#64748b"
                    value={form.notes}
                    onChangeText={(v) => setForm({ ...form, notes: v })}
                    maxLength={2000}
                />

                {error ? <Text style={styles.errorText}>{error}</Text> : null}

                <TouchableOpacity style={[styles.primaryBtn, busy === 'create' && styles.btnDisabled]} onPress={handleCreate} disabled={busy === 'create'}>
                    {busy === 'create'
                        ? <ActivityIndicator size="small" color="#fff" />
                        : <Ionicons name="sparkles" size={16} color="#fff" />}
                    <Text style={styles.primaryBtnText}>
                        {busy === 'create' ? 'Maestro îți analizează calendarul și face planul...' : 'Generează planul de bătaie'}
                    </Text>
                </TouchableOpacity>
            </View>
        </ScrollView>
    );

    const renderDetails = () => {
        const prefs = project.preferences || {};
        const facts = [
            prefs.estimated_hours ? `~${prefs.estimated_hours}h efort estimat` : 'efort estimat de Maestro',
            `sesiuni de ${prefs.session_minutes || 120} min`,
            `între ${prefs.window_start || '09:00'} și ${prefs.window_end || '20:00'}`,
            prefs.weekends === false ? 'fără weekend' : 'inclusiv weekend',
        ];
        return (
            <View style={styles.card}>
                <Text style={styles.cardTitle}>Detalii proiect</Text>
                <Text style={styles.bodyText}>{project.description}</Text>
                <View style={styles.chipRow}>
                    {facts.map((f) => (
                        <View key={f} style={styles.factChip}><Text style={styles.factChipText}>{f}</Text></View>
                    ))}
                </View>
                {prefs.notes ? <Text style={styles.mutedSmall}>Note: {prefs.notes}</Text> : null}
            </View>
        );
    };

    const renderPlan = () => {
        const plan = project.plan;
        const left = daysUntil(project.deadline);
        if (!plan || !plan.sessions?.length) {
            const lastAgentMsg = [...(project.messages || [])].reverse().find((m) => m.sender === 'assistant');
            const failed = Boolean(lastAgentMsg?.text?.startsWith('⚠️'));
            return (
                <>
                    <View style={[styles.card, { alignItems: 'center', gap: 10, paddingVertical: 32 }]}>
                        <Ionicons name={failed ? 'cloud-offline-outline' : 'hourglass-outline'} size={30} color={failed ? '#f87171' : '#64748b'} />
                        <Text style={styles.cardTitle}>
                            {failed ? 'Maestro nu a putut genera planul' : 'Încă nu există un plan'}
                        </Text>
                        <Text style={[styles.mutedSmall, { textAlign: 'center', maxWidth: 460 }]}>
                            {failed
                                ? 'Agentul AI nu a răspuns (vezi eroarea din chat). După ce problema e rezolvată, încearcă din nou.'
                                : 'Scrie-i lui Maestro în chat (ex. „Fă-mi un plan”) ca să genereze sesiunile.'}
                        </Text>
                        <TouchableOpacity
                            style={[styles.secondaryBtn, busy && styles.btnDisabled]}
                            onPress={() => handleSend(`Creează un plan de lucru pentru acest proiect, astfel încât să fie gata până la ${project.deadline}.`)}
                            disabled={Boolean(busy)}
                        >
                            <Ionicons name="refresh" size={15} color="#f8fafc" />
                            <Text style={styles.secondaryBtnText}>{failed ? 'Reîncearcă generarea' : 'Generează planul'}</Text>
                        </TouchableOpacity>
                    </View>
                    {renderDetails()}
                </>
            );
        }
        return (
            <>
                <View style={styles.statsRow}>
                    <Stat icon="layers-outline" label="Sesiuni" value={plan.sessions.length} />
                    <Stat icon="time-outline" label="Ore planificate" value={fmtHours(plan.planned_hours)} />
                    <Stat icon="analytics-outline" label="Efort estimat" value={fmtHours(plan.estimated_hours)} />
                    <Stat icon="flag-outline" label="Până la deadline" value={left >= 0 ? `${left} zile` : 'depășit'} />
                </View>

                <View style={styles.card}>
                    <Text style={styles.cardTitle}>Strategia</Text>
                    <Text style={styles.bodyText}>{plan.summary}</Text>
                    {weekendSessions > 0 && (
                        <Text style={styles.mutedSmall}>Include {weekendSessions} sesiuni în weekend.</Text>
                    )}
                    {plan.warnings?.length > 0 && (
                        <View style={styles.warningBox}>
                            {plan.warnings.map((w, i) => (
                                <View key={i} style={{ flexDirection: 'row', gap: 6 }}>
                                    <Ionicons name="warning-outline" size={14} color="#f59e0b" />
                                    <Text style={styles.warningText}>{w}</Text>
                                </View>
                            ))}
                        </View>
                    )}
                </View>

                {weeks.map((week) => (
                    <View key={week.key} style={styles.card}>
                        <View style={styles.weekHeader}>
                            <Text style={styles.cardTitle}>Săptămâna {week.label}</Text>
                            <Text style={styles.weekHours}>{fmtHours(week.minutes / 60)}</Text>
                        </View>
                        {week.days.map((day) => {
                            const d = parseRo(day.date);
                            const weekend = d.getDay() === 0 || d.getDay() === 6;
                            return (
                                <View key={day.date} style={styles.dayRow}>
                                    <Text style={[styles.dayLabel, weekend && { color: '#f59e0b' }]}>{fmtDay(day.date)}</Text>
                                    <View style={{ flex: 1, gap: 6 }}>
                                        {day.sessions.map((s, i) => (
                                            <View key={i} style={styles.sessionCard}>
                                                <Text style={styles.sessionTime}>{s.start_time}–{s.end_time}</Text>
                                                <View style={{ flex: 1, gap: 2 }}>
                                                    <Text style={styles.sessionTitle}>{s.title}</Text>
                                                    {s.milestone ? <Text style={styles.milestone}>{s.milestone}</Text> : null}
                                                </View>
                                            </View>
                                        ))}
                                    </View>
                                </View>
                            );
                        })}
                    </View>
                ))}
                {renderDetails()}
            </>
        );
    };

    const renderChat = () => {
        const messages = project.messages || [];
        return (
            <View style={[styles.chatPanel, isNarrow && { minHeight: 480 }]}>
                <View style={styles.chatHeader}>
                    <AgentAvatar agent="planner" size={34} active />
                    <View style={{ flex: 1 }}>
                        <Text style={styles.chatTitle}>Maestro</Text>
                        <Text style={styles.mutedSmall}>
                            {busy === 'chat' ? 'regenerează planul...' : 'Project Planner · discută planul cu mine'}
                        </Text>
                    </View>
                </View>
                <ScrollView ref={chatScrollRef} style={{ flex: 1 }} contentContainerStyle={styles.chatScroll}>
                    {messages.map((m, i) => <ChatBubble key={i} message={m} />)}
                    {pendingUserText ? <ChatBubble message={{ sender: 'user', text: pendingUserText }} /> : null}
                    {busy === 'chat' && (
                        <View style={styles.typingRow}>
                            <ActivityIndicator size="small" color="#f59e0b" />
                            <Text style={styles.mutedSmall}>Maestro verifică calendarul și reface planul...</Text>
                        </View>
                    )}
                </ScrollView>

                {chatDisabled ? (
                    <View style={styles.lockedBox}>
                        <Ionicons name="lock-closed-outline" size={14} color="#94a3b8" />
                        <Text style={[styles.mutedSmall, { flex: 1 }]}>
                            Planul e aprobat și e în calendar. Apasă „Replanifică” dacă vrei să-l schimbi.
                        </Text>
                    </View>
                ) : (
                    <>
                        <View style={styles.quickRow}>
                            {QUICK_REPLIES.map((q) => (
                                <TouchableOpacity
                                    key={q.label}
                                    style={[styles.quickChip, busy && styles.btnDisabled]}
                                    onPress={() => handleSend(q.text)}
                                    disabled={Boolean(busy)}
                                    title={q.text}
                                >
                                    <Text style={styles.quickChipText}>{q.label}</Text>
                                </TouchableOpacity>
                            ))}
                        </View>
                        <View style={styles.inputRow}>
                            <TextInput
                                style={styles.chatInput}
                                placeholder="ex. „Nu pot joia”, „Vreau să termin mai repede”..."
                                placeholderTextColor="#64748b"
                                value={input}
                                onChangeText={setInput}
                                multiline
                                editable={!busy}
                                onKeyPress={(e) => {
                                    const { key, shiftKey } = e.nativeEvent || {};
                                    if (key === 'Enter' && !shiftKey) {
                                        e.preventDefault();
                                        handleSend();
                                    }
                                }}
                            />
                            <TouchableOpacity
                                style={[styles.sendBtn, (!input.trim() || busy) && styles.btnDisabled]}
                                onPress={() => handleSend()}
                                disabled={!input.trim() || Boolean(busy)}
                            >
                                <Ionicons name="arrow-up" size={18} color="#fff" />
                            </TouchableOpacity>
                        </View>
                    </>
                )}
            </View>
        );
    };

    const renderProject = () => {
        if (!project) {
            return (
                <View style={[styles.card, { flex: 1, alignItems: 'center', justifyContent: 'center' }]}>
                    {busy === 'load' ? <ActivityIndicator color="#f59e0b" /> : <Text style={styles.mutedSmall}>Alege un proiect din listă.</Text>}
                </View>
            );
        }
        const meta = STATUS_META[project.status] || STATUS_META.draft;
        const hasPlan = Boolean(project.plan?.sessions?.length);
        return (
            <View style={{ flex: 1, gap: 14 }}>
                <View style={styles.projectHeader}>
                    <View style={{ flex: 1, gap: 6, minWidth: 240 }}>
                        <Text style={styles.projectTitle}>{project.title}</Text>
                        <View style={styles.headerMeta}>
                            <View style={[styles.statusPill, { backgroundColor: meta.bg }]}>
                                <Text style={[styles.statusPillText, { color: meta.color }]}>{meta.label}</Text>
                            </View>
                            {editingDeadline ? (
                                <input
                                    type="date"
                                    autoFocus
                                    defaultValue={roToIso(project.deadline)}
                                    min={new Date().toISOString().slice(0, 10)}
                                    onBlur={(e) => handleDeadlineChange(e.target.value)}
                                    onKeyDown={(e) => { if (e.key === 'Enter') handleDeadlineChange(e.target.value); }}
                                    style={{ ...htmlInputStyle, padding: '4px 8px', width: 150 }}
                                />
                            ) : (
                                <TouchableOpacity
                                    style={styles.deadlinePill}
                                    onPress={() => !chatDisabled && setEditingDeadline(true)}
                                    disabled={chatDisabled}
                                >
                                    <Ionicons name="flag" size={12} color="#f87171" />
                                    <Text style={styles.deadlineText}>
                                        Deadline: {RO_DAYS[parseRo(project.deadline).getDay()]}, {project.deadline}
                                    </Text>
                                    {!chatDisabled && <Ionicons name="pencil" size={11} color="#94a3b8" />}
                                </TouchableOpacity>
                            )}
                        </View>
                    </View>
                    <View style={styles.headerActions}>
                        {project.status === 'approved' ? (
                            <>
                                {onOpenCalendar && (
                                    <TouchableOpacity style={styles.secondaryBtn} onPress={onOpenCalendar}>
                                        <Ionicons name="calendar-outline" size={15} color="#f8fafc" />
                                        <Text style={styles.secondaryBtnText}>Vezi în calendar</Text>
                                    </TouchableOpacity>
                                )}
                                <TouchableOpacity style={styles.secondaryBtn} onPress={handleReopen} disabled={Boolean(busy)}>
                                    <Ionicons name="refresh" size={15} color="#f8fafc" />
                                    <Text style={styles.secondaryBtnText}>{busy === 'reopen' ? 'Se replanifică...' : 'Replanifică'}</Text>
                                </TouchableOpacity>
                            </>
                        ) : (
                            <TouchableOpacity
                                style={[styles.approveBtn, (!hasPlan || busy) && styles.btnDisabled]}
                                onPress={handleApprove}
                                disabled={!hasPlan || Boolean(busy)}
                            >
                                {busy === 'approve'
                                    ? <ActivityIndicator size="small" color="#fff" />
                                    : <Ionicons name="checkmark-done" size={16} color="#fff" />}
                                <Text style={styles.primaryBtnText}>Aprobă planul și pune-l în calendar</Text>
                            </TouchableOpacity>
                        )}
                        <TouchableOpacity style={styles.iconBtn} onPress={handleDelete} disabled={Boolean(busy)} title="Șterge proiectul">
                            <Ionicons name="trash-outline" size={16} color="#ef4444" />
                        </TouchableOpacity>
                    </View>
                </View>

                {error ? <Text style={styles.errorText}>{error}</Text> : null}

                <View style={[styles.split, isNarrow && { flexDirection: 'column' }]}>
                    <ScrollView style={[styles.planColumn, isNarrow && { flex: 0 }]} contentContainerStyle={{ gap: 12, paddingBottom: 20 }}>
                        {renderPlan()}
                    </ScrollView>
                    {renderChat()}
                </View>
            </View>
        );
    };

    return (
        <View style={[styles.container, isNarrow && { flexDirection: 'column' }]}>
            {renderProjectList()}
            <View style={{ flex: 1 }}>
                {showForm ? renderForm() : renderProject()}
            </View>
        </View>
    );
}

function Stat({ icon, label, value }) {
    return (
        <View style={styles.stat}>
            <Ionicons name={icon} size={16} color="#f59e0b" />
            <Text style={styles.statValue}>{value}</Text>
            <Text style={styles.mutedSmall}>{label}</Text>
        </View>
    );
}

function ChatBubble({ message }) {
    if (message.sender === 'system') {
        return (
            <View style={styles.systemBubble}>
                <Text style={styles.systemText}>{message.text}</Text>
            </View>
        );
    }
    const isUser = message.sender === 'user';
    return (
        <View style={[styles.bubbleRow, isUser && { justifyContent: 'flex-end' }]}>
            {!isUser && <AgentAvatar agent="planner" size={26} />}
            <View style={[styles.bubble, isUser ? styles.userBubble : styles.agentBubble]}>
                <Text style={styles.bubbleText}>{message.text}</Text>
                {message.plan_updated && (
                    <View style={styles.planUpdatedTag}>
                        <Ionicons name="sparkles" size={11} color="#f59e0b" />
                        <Text style={styles.planUpdatedText}>plan actualizat</Text>
                    </View>
                )}
            </View>
        </View>
    );
}

const htmlInputStyle = {
    backgroundColor: '#0b1226',
    color: '#f8fafc',
    border: '1px solid #1e2a4a',
    borderRadius: 10,
    padding: '10px 12px',
    fontSize: 14,
    colorScheme: 'dark',
    outline: 'none',
    fontFamily: 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
};

const styles = StyleSheet.create({
    container: { flex: 1, flexDirection: 'row', padding: 20, gap: 16, backgroundColor: '#0b1226' },

    listPanel: { width: 260, gap: 10 },
    listPanelNarrow: { width: '100%', maxHeight: 220 },
    newProjectBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, backgroundColor: '#d97706', paddingVertical: 12, borderRadius: 24, shadowColor: '#f59e0b', shadowOpacity: 0.35, shadowRadius: 8 },
    newProjectText: { color: '#fff', fontWeight: '700', fontSize: 14 },
    sectionLabel: { fontSize: 11, fontWeight: '700', color: '#64748b', textTransform: 'uppercase', letterSpacing: 0.8, marginTop: 6, marginLeft: 4 },
    projectItem: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 10, borderRadius: 10, borderWidth: 1, borderColor: 'transparent' },
    projectItemActive: { backgroundColor: '#111a33', borderColor: '#1e2a4a' },
    projectItemTitle: { fontSize: 13, fontWeight: '600', color: '#cbd5e1' },
    statusDot: { width: 8, height: 8, borderRadius: 4 },
    countBadge: { fontSize: 11, color: '#f59e0b', backgroundColor: 'rgba(245, 158, 11, 0.12)', paddingHorizontal: 7, paddingVertical: 2, borderRadius: 8, fontWeight: '700' },

    formWrap: { gap: 16, maxWidth: 1040, width: '100%', paddingBottom: 30 },
    hero: { flexDirection: 'row', gap: 16, alignItems: 'center', backgroundColor: 'rgba(245, 158, 11, 0.06)', borderWidth: 1, borderColor: 'rgba(245, 158, 11, 0.25)', borderRadius: 16, padding: 18 },
    heroTitle: { fontSize: 22, fontWeight: '800', color: '#f8fafc' },
    heroSub: { fontSize: 13, color: '#cbd5e1', lineHeight: 19 },

    card: { backgroundColor: '#111a33', borderRadius: 14, borderWidth: 1, borderColor: '#1e2a4a', padding: 16, gap: 10 },
    cardTitle: { fontSize: 14, fontWeight: '700', color: '#f8fafc' },
    bodyText: { fontSize: 13, color: '#cbd5e1', lineHeight: 20 },
    mutedSmall: { fontSize: 12, color: '#64748b' },
    fieldLabel: { fontSize: 12, fontWeight: '600', color: '#94a3b8', marginTop: 4 },
    input: { backgroundColor: '#0b1226', borderWidth: 1, borderColor: '#1e2a4a', borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, color: '#f8fafc', fontSize: 14 },
    textArea: { minHeight: 120, textAlignVertical: 'top' },
    row: { flexDirection: 'row', gap: 12, alignItems: 'flex-start', flexWrap: 'wrap' },
    timeRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    timeInput: { flex: 1, minWidth: 0, textAlign: 'center' },
    timeDash: { color: '#64748b', fontSize: 16 },
    col: { flex: 1, minWidth: 220, gap: 6 },
    chipRow: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
    factChip: { backgroundColor: '#0b1226', borderWidth: 1, borderColor: '#1e2a4a', borderRadius: 12, paddingHorizontal: 10, paddingVertical: 4 },
    factChipText: { fontSize: 12, color: '#94a3b8' },
    chip: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 20, borderWidth: 1, borderColor: '#1e2a4a', backgroundColor: '#0b1226' },
    chipActive: { borderColor: '#f59e0b', backgroundColor: 'rgba(245, 158, 11, 0.12)' },
    chipText: { color: '#94a3b8', fontSize: 13, fontWeight: '600' },
    chipTextActive: { color: '#fbbf24' },
    toggle: { flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderColor: '#1e2a4a', borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, backgroundColor: '#0b1226' },
    toggleOn: { borderColor: 'rgba(245, 158, 11, 0.4)' },
    toggleText: { color: '#cbd5e1', fontSize: 13 },
    errorText: { color: '#f87171', fontSize: 13 },

    primaryBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, backgroundColor: '#d97706', paddingVertical: 13, borderRadius: 12, marginTop: 8 },
    primaryBtnText: { color: '#fff', fontSize: 14, fontWeight: '700' },
    approveBtn: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: '#16a34a', paddingHorizontal: 16, paddingVertical: 10, borderRadius: 10 },
    secondaryBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: '#1e2a4a', paddingHorizontal: 14, paddingVertical: 10, borderRadius: 10 },
    secondaryBtnText: { color: '#f8fafc', fontSize: 13, fontWeight: '600' },
    iconBtn: { width: 38, height: 38, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(239, 68, 68, 0.1)' },
    btnDisabled: { opacity: 0.5 },

    projectHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', backgroundColor: '#111a33', borderRadius: 14, borderWidth: 1, borderColor: '#1e2a4a', padding: 14 },
    projectTitle: { fontSize: 18, fontWeight: '800', color: '#f8fafc' },
    headerMeta: { flexDirection: 'row', gap: 8, alignItems: 'center', flexWrap: 'wrap' },
    headerActions: { flexDirection: 'row', gap: 8, alignItems: 'center', flexWrap: 'wrap' },
    statusPill: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 20 },
    statusPillText: { fontSize: 11, fontWeight: '700' },
    deadlinePill: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 10, paddingVertical: 4, borderRadius: 20, backgroundColor: 'rgba(248, 113, 113, 0.1)' },
    deadlineText: { fontSize: 11, color: '#fca5a5', fontWeight: '700' },

    split: { flex: 1, flexDirection: 'row', gap: 14 },
    planColumn: { flex: 1.3 },
    statsRow: { flexDirection: 'row', gap: 10, flexWrap: 'wrap' },
    stat: { flex: 1, minWidth: 120, backgroundColor: '#111a33', borderRadius: 12, borderWidth: 1, borderColor: '#1e2a4a', padding: 12, gap: 4 },
    statValue: { fontSize: 20, fontWeight: '800', color: '#f8fafc' },
    warningBox: { gap: 6, backgroundColor: 'rgba(245, 158, 11, 0.08)', borderRadius: 10, padding: 10 },
    warningText: { flex: 1, fontSize: 12, color: '#fcd34d' },
    weekHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
    weekHours: { fontSize: 12, color: '#f59e0b', fontWeight: '700' },
    dayRow: { flexDirection: 'row', gap: 12, paddingTop: 8, borderTopWidth: 1, borderTopColor: '#1a2442' },
    dayLabel: { width: 92, fontSize: 12, fontWeight: '700', color: '#94a3b8', paddingTop: 8 },
    sessionCard: { flexDirection: 'row', gap: 12, alignItems: 'center', backgroundColor: '#0b1226', borderLeftWidth: 3, borderLeftColor: '#f59e0b', borderRadius: 8, paddingHorizontal: 12, paddingVertical: 8 },
    sessionTime: { fontSize: 12, fontWeight: '700', color: '#fbbf24', width: 86 },
    sessionTitle: { fontSize: 13, color: '#f8fafc', fontWeight: '600' },
    milestone: { fontSize: 11, color: '#64748b' },

    chatPanel: { flex: 1, minWidth: 320, backgroundColor: '#111a33', borderRadius: 14, borderWidth: 1, borderColor: '#1e2a4a', overflow: 'hidden' },
    chatHeader: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12, borderBottomWidth: 1, borderBottomColor: '#1e2a4a' },
    chatTitle: { fontSize: 14, fontWeight: '700', color: '#f8fafc' },
    chatScroll: { padding: 12, gap: 10 },
    bubbleRow: { flexDirection: 'row', gap: 8, alignItems: 'flex-end' },
    bubble: { maxWidth: '85%', borderRadius: 14, paddingHorizontal: 12, paddingVertical: 9, gap: 6 },
    userBubble: { backgroundColor: '#4f46e5', borderBottomRightRadius: 4 },
    agentBubble: { backgroundColor: '#0b1226', borderWidth: 1, borderColor: '#1e2a4a', borderBottomLeftRadius: 4 },
    bubbleText: { fontSize: 13, color: '#f8fafc', lineHeight: 19 },
    planUpdatedTag: { flexDirection: 'row', alignItems: 'center', gap: 4, alignSelf: 'flex-start', backgroundColor: 'rgba(245, 158, 11, 0.12)', borderRadius: 8, paddingHorizontal: 6, paddingVertical: 2 },
    planUpdatedText: { fontSize: 10, color: '#fbbf24', fontWeight: '700' },
    systemBubble: { alignSelf: 'center', maxWidth: '95%', backgroundColor: 'rgba(148, 163, 184, 0.08)', borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8 },
    systemText: { fontSize: 12, color: '#cbd5e1', lineHeight: 18 },
    typingRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingLeft: 34 },
    quickRow: { flexDirection: 'row', flexWrap: 'wrap', flexGrow: 0, flexShrink: 0, gap: 6, paddingHorizontal: 12, paddingVertical: 8, borderTopWidth: 1, borderTopColor: '#1e2a4a' },
    quickChip: { alignSelf: 'flex-start', borderWidth: 1, borderColor: 'rgba(245, 158, 11, 0.35)', backgroundColor: 'rgba(245, 158, 11, 0.06)', borderRadius: 16, paddingHorizontal: 10, paddingVertical: 5 },
    quickChipText: { fontSize: 12, color: '#fbbf24' },
    inputRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 8, padding: 12, paddingTop: 0 },
    chatInput: { flex: 1, minHeight: 42, maxHeight: 120, backgroundColor: '#0b1226', borderWidth: 1, borderColor: '#1e2a4a', borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, color: '#f8fafc', fontSize: 13 },
    sendBtn: { width: 42, height: 42, borderRadius: 12, backgroundColor: '#d97706', alignItems: 'center', justifyContent: 'center' },
    lockedBox: { flexDirection: 'row', alignItems: 'center', gap: 8, margin: 12, padding: 10, borderRadius: 10, backgroundColor: 'rgba(148, 163, 184, 0.08)' },
});
