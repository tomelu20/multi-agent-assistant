import React, { useState, useEffect, useCallback } from 'react';
import { StyleSheet, Text, View, TextInput, TouchableOpacity, ScrollView, Switch, ActivityIndicator } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { api } from '../services/api'; // Ajustează calea către api.js dacă este diferită

const SYSTEM_SETTING_KEYS = {
    USE_MEMORY: 'use_memory_in_planner',
    REQUIRE_APPROVAL: 'require_write_approval',
};

// Durata după care expiră automat o intrare din memoria pe termen scurt.
const SHORT_TERM_DURATIONS = [1, 3, 7, 14, 30];
const DEFAULT_SHORT_TERM_DAYS = 7;

const formatExpiry = (isoString) => {
    if (!isoString) return null;
    const date = new Date(isoString);
    if (Number.isNaN(date.getTime())) return null;
    const msLeft = date.getTime() - Date.now();
    const daysLeft = Math.ceil(msLeft / (24 * 60 * 60 * 1000));
    const when = date.toLocaleDateString('ro-RO', { day: '2-digit', month: '2-digit', year: 'numeric' });
    if (msLeft <= 0) return `Expirat (${when})`;
    if (daysLeft <= 1) return `Expiră în mai puțin de o zi (${when})`;
    return `Expiră în ${daysLeft} zile (${when})`;
};

const formatDate = (isoString) => {
    if (!isoString) return 'Necunoscut';
    const date = new Date(isoString);
    if (Number.isNaN(date.getTime())) return isoString;
    return date.toLocaleString('ro-RO', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
    });
};

export default function MemoryPreferences({ accessToken = null }) {
    const [memories, setMemories] = useState([]);
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState(null);

    const [useMemoryInPlanner, setUseMemoryInPlanner] = useState(true);
    const [requireWriteApproval, setRequireWriteApproval] = useState(true);

    const [newType, setNewType] = useState('long_term');
    const [newKey, setNewKey] = useState('');
    const [newValue, setNewValue] = useState('');
    const [newDurationDays, setNewDurationDays] = useState(DEFAULT_SHORT_TERM_DAYS);

    const fetchMemories = useCallback(async () => {
        if (!accessToken) {
            setLoading(false);
            setError('Lipsește token-ul de autentificare. Te rugăm să te autentifici.');
            return;
        }

        try {
            setLoading(true);
            setError(null);
            const data = await api.getMemories(accessToken);
            const list = Array.isArray(data) ? data : [];
            setMemories(list);

            const plannerSetting = list.find(
                m => m.memory_type === 'long_term' && m.KEY === SYSTEM_SETTING_KEYS.USE_MEMORY
            );
            if (plannerSetting) {
                setUseMemoryInPlanner(plannerSetting.value === 'true');
            }

            const approvalSetting = list.find(
                m => m.memory_type === 'long_term' && m.KEY === SYSTEM_SETTING_KEYS.REQUIRE_APPROVAL
            );
            if (approvalSetting) {
                setRequireWriteApproval(approvalSetting.value === 'true');
            }
        } catch (err) {
            setError(err.message || 'Eroare la încărcarea memoriilor.');
        } finally {
            setLoading(false);
        }
    }, [accessToken]);

    useEffect(() => {
        fetchMemories();
    }, [fetchMemories]);

    const longTermMemories = memories.filter(m => m.memory_type === 'long_term');
    const shortTermMemories = memories.filter(m => m.memory_type === 'short_term');

    const handleToggleSystemPreference = async (key, nextValue, setter) => {
        const previousValue = !nextValue;
        setter(nextValue);

        if (!accessToken) {
            return;
        }

        try {
            const saved = await api.saveMemory(accessToken, {
                memory_type: 'long_term',
                KEY: key,
                value: String(nextValue),
            });
            setMemories(prev => {
                const exists = prev.some(m => m.id === saved.id);
                return exists
                    ? prev.map(m => (m.id === saved.id ? saved : m))
                    : [saved, ...prev];
            });
        } catch (err) {
            setter(previousValue);
            setError(err.message || 'Nu s-a putut actualiza preferința.');
        }
    };

    const handleAddMemory = async () => {
        if (!newKey.trim() || !newValue.trim() || saving || !accessToken) return;

        try {
            setSaving(true);
            setError(null);
            const saved = await api.saveMemory(accessToken, {
                memory_type: newType,
                KEY: newKey.trim().toLowerCase().replace(/\s+/g, '_'),
                value: newValue.trim(),
                expires_in_days: newType === 'short_term' ? newDurationDays : null,
            });

            setMemories(prev => {
                const exists = prev.some(m => m.id === saved.id);
                return exists
                    ? prev.map(m => (m.id === saved.id ? saved : m))
                    : [saved, ...prev];
            });
            setNewKey('');
            setNewValue('');
        } catch (err) {
            setError(err.message || 'Eroare la salvarea în memorie.');
        } finally {
            setSaving(false);
        }
    };

    const handleDeleteMemory = async (id) => {
        if (!accessToken) return;
        const previous = memories;
        setMemories(prev => prev.filter(m => m.id !== id));

        try {
            await api.deleteMemory(accessToken, id);
        } catch (err) {
            setMemories(previous);
            setError(err.message || 'Nu s-a putut șterge intrarea.');
        }
    };

    const handleClearShortTerm = async () => {
        if (!accessToken) return;
        const previous = memories;
        setMemories(prev => prev.filter(m => m.memory_type !== 'short_term'));

        try {
            await api.clearShortTermMemories(accessToken);
        } catch (err) {
            setMemories(previous);
            setError(err.message || 'Nu s-a putut reseta memoria pe termen scurt.');
        }
    };

    return (
        <View style={styles.container}>
            <View style={styles.topBar}>
                <View>
                    <Text style={styles.pageTitle}>Memorie & Preferințe Utilizator</Text>
                    <Text style={styles.pageSub}>
                        Control transparent asupra contextului pe termen scurt și preferințelor persistente (GDPR / User-controlled deletion).
                    </Text>
                </View>

                <View style={styles.togglesGroup}>
                    <View style={styles.switchCard}>
                        <View>
                            <Text style={styles.switchTitle}>Reutilizare Context în Planner</Text>
                            <Text style={styles.switchSub}>
                                {useMemoryInPlanner ? 'Activ (cu memorie)' : 'Dezactivat (baseline fără memorie)'}
                            </Text>
                        </View>
                        <Switch
                            value={useMemoryInPlanner}
                            onValueChange={(val) =>
                                handleToggleSystemPreference(SYSTEM_SETTING_KEYS.USE_MEMORY, val, setUseMemoryInPlanner)
                            }
                            trackColor={{ false: '#1e2a4a', true: '#4f46e5' }}
                            thumbColor="#f8fafc"
                        />
                    </View>

                    <View style={styles.switchCard}>
                        <View>
                            <Text style={styles.switchTitle}>Human-in-the-Loop</Text>
                            <Text style={styles.switchSub}>Aprobare obligatorie la scriere</Text>
                        </View>
                        <Switch
                            value={requireWriteApproval}
                            onValueChange={(val) =>
                                handleToggleSystemPreference(SYSTEM_SETTING_KEYS.REQUIRE_APPROVAL, val, setRequireWriteApproval)
                            }
                            trackColor={{ false: '#1e2a4a', true: '#10b981' }}
                            thumbColor="#f8fafc"
                        />
                    </View>
                </View>
            </View>

            {error && (
                <View style={styles.errorBanner}>
                    <Ionicons name="alert-circle-outline" size={16} color="#f87171" />
                    <Text style={styles.errorText}>{error}</Text>
                    <TouchableOpacity onPress={fetchMemories}>
                        <Text style={styles.retryText}>Reîncearcă</Text>
                    </TouchableOpacity>
                </View>
            )}

            <View style={styles.addCard}>
                <Text style={styles.sectionLabel}>ADAUGĂ INTRARE ÎN MEMORIE (USER_MEMORIES)</Text>
                <View style={styles.formRow}>
                    <View style={styles.typeSwitch}>
                        <TouchableOpacity
                            style={[styles.typeBtn, newType === 'long_term' && styles.typeBtnActive]}
                            onPress={() => setNewType('long_term')}
                        >
                            <Text style={[styles.typeBtnText, newType === 'long_term' && styles.typeBtnTextActive]}>Long-Term</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                            style={[styles.typeBtn, newType === 'short_term' && styles.typeBtnActive]}
                            onPress={() => setNewType('short_term')}
                        >
                            <Text style={[styles.typeBtnText, newType === 'short_term' && styles.typeBtnTextActive]}>Short-Term</Text>
                        </TouchableOpacity>
                    </View>

                    {newType === 'short_term' && (
                        <View style={styles.typeSwitch}>
                            {SHORT_TERM_DURATIONS.map(days => (
                                <TouchableOpacity
                                    key={days}
                                    style={[styles.typeBtn, newDurationDays === days && styles.durationBtnActive]}
                                    onPress={() => setNewDurationDays(days)}
                                >
                                    <Text style={[styles.typeBtnText, newDurationDays === days && styles.typeBtnTextActive]}>
                                        {days === 1 ? '1 zi' : `${days} zile`}
                                    </Text>
                                </TouchableOpacity>
                            ))}
                        </View>
                    )}

                    <TextInput
                        style={[styles.input, { width: 200 }]}
                        placeholder="Cheie (ex: preferred_language)"
                        placeholderTextColor="#64748b"
                        value={newKey}
                        onChangeText={setNewKey}
                    />

                    <TextInput
                        style={[styles.input, { flex: 1 }]}
                        placeholder="Valoare / Preferință (ex: Răspunde concis în limba română)"
                        placeholderTextColor="#64748b"
                        value={newValue}
                        onChangeText={setNewValue}
                    />

                    <TouchableOpacity
                        style={[styles.saveBtn, saving && { opacity: 0.6 }]}
                        onPress={handleAddMemory}
                        disabled={saving}
                    >
                        {saving ? (
                            <ActivityIndicator size="small" color="#fff" />
                        ) : (
                            <Ionicons name="add-circle-outline" size={16} color="#fff" />
                        )}
                        <Text style={styles.saveBtnText}>Salvează în Memorie</Text>
                    </TouchableOpacity>
                </View>
            </View>

            {loading ? (
                <View style={styles.loadingContainer}>
                    <ActivityIndicator size="large" color="#4f46e5" />
                    <Text style={styles.loadingText}>Se încarcă memoriile din baza de date...</Text>
                </View>
            ) : (
                <View style={styles.columnsSplit}>
                    <View style={styles.memoryColumn}>
                        <View style={styles.colHeader}>
                            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                                <Ionicons name="server-outline" size={16} color="#818cf8" />
                                <Text style={styles.colTitle}>Memorie pe Termen Lung ({longTermMemories.length})</Text>
                            </View>
                            <Text style={styles.colBadge}>Nu expiră</Text>
                        </View>

                        <ScrollView contentContainerStyle={styles.cardsList} showsVerticalScrollIndicator={false}>
                            {longTermMemories.length === 0 ? (
                                <Text style={styles.emptyText}>Nu există preferințe salvate pe termen lung.</Text>
                            ) : (
                                longTermMemories.map(item => (
                                    <View key={item.id} style={styles.memCard}>
                                        <View style={styles.memTop}>
                                            <Text style={styles.memKey}>{item.KEY}</Text>
                                            <TouchableOpacity onPress={() => handleDeleteMemory(item.id)} style={styles.deleteBtn}>
                                                <Ionicons name="trash-outline" size={15} color="#f87171" />
                                            </TouchableOpacity>
                                        </View>
                                        <Text style={styles.memValue}>{item.value}</Text>
                                        <Text style={styles.memDate}>Actualizat: {formatDate(item.updated_at)}</Text>
                                    </View>
                                ))
                            )}
                        </ScrollView>
                    </View>

                    <View style={styles.memoryColumn}>
                        <View style={styles.colHeader}>
                            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                                <Ionicons name="flash-outline" size={16} color="#34d399" />
                                <Text style={styles.colTitle}>Memorie pe Termen Scurt ({shortTermMemories.length})</Text>
                            </View>
                            {shortTermMemories.length > 0 && (
                                <TouchableOpacity style={styles.clearBtn} onPress={handleClearShortTerm}>
                                    <Text style={styles.clearBtnText}>Resetează sesiunea</Text>
                                </TouchableOpacity>
                            )}
                        </View>

                        <ScrollView contentContainerStyle={styles.cardsList} showsVerticalScrollIndicator={false}>
                            {shortTermMemories.length === 0 ? (
                                <Text style={styles.emptyText}>Contextul sesiunii curente este gol.</Text>
                            ) : (
                                shortTermMemories.map(item => (
                                    <View key={item.id} style={[styles.memCard, { borderColor: 'rgba(52, 211, 153, 0.25)' }]}>
                                        <View style={styles.memTop}>
                                            <Text style={[styles.memKey, { color: '#34d399' }]}>{item.KEY}</Text>
                                            <TouchableOpacity onPress={() => handleDeleteMemory(item.id)} style={styles.deleteBtn}>
                                                <Ionicons name="trash-outline" size={15} color="#f87171" />
                                            </TouchableOpacity>
                                        </View>
                                        <Text style={styles.memValue}>{item.value}</Text>
                                        <Text style={styles.memDate}>Actualizat: {formatDate(item.updated_at)}</Text>
                                        {item.expires_at && (
                                            <View style={styles.expiryRow}>
                                                <Ionicons name="time-outline" size={11} color="#34d399" />
                                                <Text style={styles.expiryText}>{formatExpiry(item.expires_at)}</Text>
                                            </View>
                                        )}
                                    </View>
                                ))
                            )}
                        </ScrollView>
                    </View>
                </View>
            )}
        </View>
    );
}

const styles = StyleSheet.create({
    container: { flex: 1, padding: 24, backgroundColor: '#0b1226', gap: 16 },
    topBar: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', backgroundColor: '#111a33', padding: 16, borderRadius: 16, borderWidth: 1, borderColor: '#1e2a4a', flexWrap: 'wrap', gap: 12 },
    pageTitle: { fontSize: 19, fontWeight: '700', color: '#f8fafc' },
    pageSub: { fontSize: 13, color: '#94a3b8', marginTop: 4, maxWidth: 560 },
    togglesGroup: { flexDirection: 'row', gap: 10, flexWrap: 'wrap' },
    switchCard: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: '#0b1226', borderWidth: 1, borderColor: '#1e2a4a', borderRadius: 12, paddingHorizontal: 14, paddingVertical: 8 },
    switchTitle: { fontSize: 12, fontWeight: '700', color: '#f8fafc' },
    switchSub: { fontSize: 10, color: '#94a3b8' },

    errorBanner: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: 'rgba(239, 68, 68, 0.12)', borderWidth: 1, borderColor: 'rgba(239, 68, 68, 0.3)', paddingHorizontal: 14, paddingVertical: 10, borderRadius: 12 },
    errorText: { flex: 1, color: '#fca5a5', fontSize: 12 },
    retryText: { color: '#f87171', fontSize: 12, fontWeight: '700', textDecorationLine: 'underline' },

    addCard: { backgroundColor: '#111a33', borderRadius: 16, borderWidth: 1, borderColor: '#1e2a4a', padding: 14, gap: 10 },
    sectionLabel: { fontSize: 11, fontWeight: '700', color: '#64748b', letterSpacing: 0.7 },
    formRow: { flexDirection: 'row', gap: 10, alignItems: 'center', flexWrap: 'wrap' },
    typeSwitch: { flexDirection: 'row', backgroundColor: '#0b1226', borderRadius: 10, padding: 3, borderWidth: 1, borderColor: '#1e2a4a' },
    typeBtn: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 7 },
    typeBtnActive: { backgroundColor: '#4f46e5' },
    typeBtnText: { fontSize: 12, color: '#94a3b8', fontWeight: '500' },
    typeBtnTextActive: { color: '#fff', fontWeight: '600' },
    input: { height: 38, backgroundColor: '#0b1226', borderWidth: 1, borderColor: '#1e2a4a', borderRadius: 10, paddingHorizontal: 12, color: '#f8fafc', fontSize: 13 },
    saveBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: '#4f46e5', height: 38, paddingHorizontal: 14, borderRadius: 10 },
    saveBtnText: { color: '#fff', fontSize: 12, fontWeight: '600' },

    loadingContainer: { flex: 1, justifyContent: 'center', alignItems: 'center', gap: 10 },
    loadingText: { color: '#94a3b8', fontSize: 13 },

    columnsSplit: { flex: 1, flexDirection: 'row', gap: 16 },
    memoryColumn: { flex: 1, backgroundColor: '#111a33', borderRadius: 16, borderWidth: 1, borderColor: '#1e2a4a', padding: 16, gap: 12 },
    colHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', borderBottomWidth: 1, borderBottomColor: '#1e2a4a', paddingBottom: 10 },
    colTitle: { fontSize: 14, fontWeight: '700', color: '#f8fafc' },
    colBadge: { fontSize: 10, color: '#818cf8', backgroundColor: 'rgba(99, 102, 241, 0.12)', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6, fontWeight: '600' },
    clearBtn: { backgroundColor: 'rgba(239, 68, 68, 0.12)', paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6 },
    clearBtnText: { fontSize: 11, color: '#f87171', fontWeight: '600' },

    cardsList: { gap: 10 },
    memCard: { backgroundColor: '#0b1226', borderWidth: 1, borderColor: '#1e2a4a', borderRadius: 12, padding: 12, gap: 6 },
    memTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
    memKey: { fontSize: 12, fontWeight: '700', color: '#818cf8', fontFamily: 'monospace' },
    deleteBtn: { padding: 4 },
    memValue: { fontSize: 13, color: '#e2e8f0', lineHeight: 19 },
    memDate: { fontSize: 10, color: '#64748b' },
    expiryRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
    expiryText: { fontSize: 10, color: '#34d399', fontWeight: '600' },
    durationBtnActive: { backgroundColor: '#059669' },
    emptyText: { fontSize: 12, color: '#64748b', fontStyle: 'italic' },
});