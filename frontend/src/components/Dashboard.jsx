import React, { useState, useEffect, useCallback } from 'react';
import { StyleSheet, View, SafeAreaView, Text, TouchableOpacity, useWindowDimensions } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import Sidebar from './Sidebar';
import ChatArea from './ChatArea';
import Calendar from './Calendar';
import EmailAssistant from './EmailAssistant';
import TasksNotes from './TasksNotes';
import MemoryPreferences from './MemoryPreferences';
import EvaluationMetrics from './EvaluationMetrics';
import ProjectPlanner from './ProjectPlanner';
import { api } from '../services/api';

const STORAGE_USER_ID_KEY = 'productivity_assistant_user_id';
const STORAGE_USER_NAME_KEY = 'productivity_assistant_user_name';
const STORAGE_TOKEN_KEY = 'productivity_assistant_access_token';

export default function Dashboard({ route, navigation }) {
    const paramUserId = route?.params?.userId;
    const paramUserName = route?.params?.userName;
    const paramToken = route?.params?.accessToken;

    const [userId, setUserId] = useState(() => {
        if (paramUserId) return paramUserId;
        try {
            return typeof window !== 'undefined' ? window.localStorage.getItem(STORAGE_USER_ID_KEY) : null;
        } catch (_) {
            return null;
        }
    });

    const [userName, setUserName] = useState(() => {
        if (paramUserName) return paramUserName;
        try {
            return (typeof window !== 'undefined' && window.localStorage.getItem(STORAGE_USER_NAME_KEY)) || 'Utilizator';
        } catch (_) {
            return 'Utilizator';
        }
    });

    const [accessToken, setAccessToken] = useState(() => {
        if (paramToken) return paramToken;
        try {
            if (typeof window !== 'undefined') {
                return (
                    window.localStorage.getItem(STORAGE_TOKEN_KEY) ||
                    window.localStorage.getItem('access_token') ||
                    window.localStorage.getItem('token') ||
                    null
                );
            }
        } catch (_) {}
        return null;
    });

    useEffect(() => {
        if (paramUserId) {
            setUserId(paramUserId);
            try {
                if (typeof window !== 'undefined') {
                    window.localStorage.setItem(STORAGE_USER_ID_KEY, String(paramUserId));
                }
            } catch (_) {}
        }
        if (paramUserName) {
            setUserName(paramUserName);
            try {
                if (typeof window !== 'undefined') {
                    window.localStorage.setItem(STORAGE_USER_NAME_KEY, String(paramUserName));
                }
            } catch (_) {}
        }
        if (paramToken) {
            setAccessToken(paramToken);
            try {
                if (typeof window !== 'undefined') {
                    window.localStorage.setItem(STORAGE_TOKEN_KEY, String(paramToken));
                }
            } catch (_) {}
        }
    }, [paramUserId, paramUserName, paramToken]);

    const [isSidebarOpen, setIsSidebarOpen] = useState(true);
    // Pe desktop meniul lateral are propriul buton ☰; pe mobil sidebar-ul dispare complet când e închis,
    // așa că butonul din bara de sus e necesar doar acolo.
    const { width: windowWidth } = useWindowDimensions();
    const isMobile = windowWidth < 768;
    const [activeSection, setActiveSection] = useState('chat');

    const [chatHistory, setChatHistory] = useState([]);
    const [currentChatId, setCurrentChatId] = useState(null);
    const [isDraftChat, setIsDraftChat] = useState(true);
    const [messages, setMessages] = useState([]);
    const [pendingApproval, setPendingApproval] = useState(false);
    const [pendingActions, setPendingActions] = useState([]);
    const [isAgentRunning, setIsAgentRunning] = useState(false);

    const loadChatSession = useCallback(async (chatId) => {
        if (!chatId) {
            setCurrentChatId(null);
            setIsDraftChat(false);
            setMessages([]);
            setPendingApproval(false);
            setPendingActions([]);
            return;
        }

        setCurrentChatId(chatId);
        setIsDraftChat(false);

        try {
            const data = await api.getChatMessages(chatId);
            if (data && Array.isArray(data.messages)) {
                setMessages(data.messages);
            } else {
                setMessages([]);
            }
            setPendingApproval(Boolean(data?.requiresApproval));
            setPendingActions(Array.isArray(data?.pendingActions) ? data.pendingActions : []);
        } catch (err) {
            console.error("Eroare încărcare istoric chat:", err);
        }
    }, []);

    useEffect(() => {
        api.getChats(userId).then(chats => {
            const list = Array.isArray(chats) ? chats : [];
            setChatHistory(list);
            if (list.length > 0) {
                if (list[0].user_id) {
                    setUserId(list[0].user_id);
                    try {
                        if (typeof window !== 'undefined') {
                            window.localStorage.setItem(STORAGE_USER_ID_KEY, String(list[0].user_id));
                        }
                    } catch (_) {}
                }
            }
            // Nu deschidem automat ultimul chat: la intrarea în aplicație
            // utilizatorul pornește dintr-un chat nou (draft), creat la primul mesaj.
        }).catch(err => console.error("Eroare preluare chat-uri:", err));
    }, [userId]);

    const handleNewChat = () => {
        if (isDraftChat && messages.length === 0) {
            setCurrentChatId(null);
            setMessages([]);
            setPendingApproval(false);
            setPendingActions([]);
            return;
        }
        setCurrentChatId(null);
        setIsDraftChat(true);
        setMessages([]);
        setPendingApproval(false);
        setPendingActions([]);
    };

    const handleSendMessage = async (text, file, agent) => {
        let activeId = currentChatId;
        const cleanText = (text && text.trim()) ? text.trim() : '';
        const normalizedFile = file && file.name
            ? {
                name: file.name,
                ext: file.ext || (file.name.includes('.') ? file.name.split('.').pop().toUpperCase() : 'FILE'),
                size: file.size || 0,
                source: file.source || 'local'
            }
            : null;
        const topicFallback = cleanText || (normalizedFile ? normalizedFile.name : '');

        try {
            if (!activeId) {
                const newChat = await api.createChat(userId, topicFallback, normalizedFile);
                activeId = newChat.id;
                setCurrentChatId(activeId);
                setIsDraftChat(false);
                setChatHistory(prev => [newChat, ...prev]);
            }

            const userMsg = { sender: 'user', text: cleanText, file: normalizedFile, agent };
            setMessages(prev => [...prev, userMsg]);

            setIsAgentRunning(Boolean(cleanText));
            const response = await api.sendMessage(activeId, cleanText, normalizedFile);
            setIsAgentRunning(false);

            if (response?.reply) {
                setMessages(prev => [
                    ...prev,
                    { sender: 'assistant', text: response.reply, file: null }
                ]);
            }
            setPendingApproval(Boolean(response?.requiresApproval));
            setPendingActions(Array.isArray(response?.pendingActions) ? response.pendingActions : []);

            if (response?.newTitle) {
                setChatHistory(prev => prev.map(chat =>
                    chat.id === activeId ? { ...chat, title: response.newTitle } : chat
                ));
            }

        } catch (err) {
            setIsAgentRunning(false);
            console.error("Eroare trimitere mesaj:", err);
        }
    };

    const handleApprovalDecision = async (decision, approvalId = null) => {
        if (!currentChatId) return;
        try {
            const response = decision === 'approve'
                ? await api.approveAction(currentChatId, approvalId)
                : await api.rejectAction(currentChatId, approvalId);
            const remaining = Array.isArray(response?.pendingActions) ? response.pendingActions : [];
            setPendingActions(remaining);
            setPendingApproval(remaining.length > 0);
            if (response?.message) {
                setMessages(prev => [
                    ...prev,
                    { sender: 'assistant', text: response.message, file: null }
                ]);
            }
        } catch (err) {
            console.error("Eroare aprobare:", err);
        }
    };

    const handleApprove = (approvalId = null) => handleApprovalDecision('approve', approvalId);
    const handleReject = (approvalId = null) => handleApprovalDecision('reject', approvalId);

    const handleLogout = () => {
        try {
            if (typeof window !== 'undefined') {
                window.localStorage.removeItem(STORAGE_TOKEN_KEY);
                window.localStorage.removeItem('access_token');
                window.localStorage.removeItem('token');
            }
        } catch (_) {}
        navigation.reset({ index: 0, routes: [{ name: 'Login' }] });
    };

    return (
        <SafeAreaView style={styles.container}>
            <View style={styles.topNav}>
                <div style={{ display: 'flex', flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                    {isMobile && (
                        <TouchableOpacity style={styles.menuToggleBtn} onPress={() => setIsSidebarOpen(!isSidebarOpen)}>
                            <Ionicons name="menu-outline" size={20} color="#f8fafc" />
                        </TouchableOpacity>
                    )}
                    <View style={styles.navBrand}>
                        <Ionicons name="sparkles" size={18} color="#818cf8" />
                        <Text style={styles.navTitle}>Productivity Assistant</Text>
                    </View>
                </div>

                <div style={{ display: 'flex', flexDirection: 'row', alignItems: 'center', gap: 16 }}>
                    <View style={styles.userBadge}>
                        <Ionicons name="person-circle-outline" size={18} color="#94a3b8" />
                        <Text style={styles.userBadgeText}>Salut, {userName}</Text>
                    </View>
                    <TouchableOpacity style={styles.logoutBtn} onPress={handleLogout}>
                        <Ionicons name="log-out-outline" size={16} color="#ef4444" />
                        <Text style={styles.logoutText}>Deconectare</Text>
                    </TouchableOpacity>
                </div>
            </View>

            <View style={styles.mainLayout}>
                <Sidebar
                    isOpen={isSidebarOpen}
                    toggleSidebar={() => setIsSidebarOpen(!isSidebarOpen)}
                    activeSection={activeSection}
                    setActiveSection={setActiveSection}
                    chatHistory={chatHistory}
                    selectChat={loadChatSession}
                    currentChatId={currentChatId}
                    onNewChat={handleNewChat}
                />

                {activeSection === 'chat' && (
                    <ChatArea
                        messages={messages}
                        onSendMessage={handleSendMessage}
                        pendingApproval={pendingApproval}
                        pendingActions={pendingActions}
                        isAgentRunning={isAgentRunning}
                        onApprove={handleApprove}
                        onReject={handleReject}
                        onNavigate={setActiveSection}
                    />
                )}

                {activeSection === 'calendar' && (
                    <Calendar userId={userId} accessToken={accessToken} onOpenProjects={() => setActiveSection('projects')} />
                )}

                {activeSection === 'projects' && (
                    <ProjectPlanner accessToken={accessToken} onOpenCalendar={() => setActiveSection('calendar')} />
                )}

                {activeSection === 'email' && (
                    <EmailAssistant accessToken={accessToken} />
                )}

                {activeSection === 'tasks' && (
                    <TasksNotes />
                )}

                {activeSection === 'memory' && (
                    <MemoryPreferences userId={userId} accessToken={accessToken} />
                )}

                {activeSection === 'metrics' && (
                    <EvaluationMetrics />
                )}
            </View>
        </SafeAreaView>
    );
}

const styles = StyleSheet.create({
    container: { flex: 1, backgroundColor: '#0b1226' },
    topNav: { height: 56, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 20, borderBottomWidth: 1, borderBottomColor: '#1e2a4a', backgroundColor: '#111a33' },
    menuToggleBtn: { width: 34, height: 34, borderRadius: 8, justifyContent: 'center', alignItems: 'center', backgroundColor: 'rgba(255,255,255,0.03)' },
    navBrand: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    navTitle: { fontSize: 15, fontWeight: '700', color: '#f8fafc' },
    userBadge: { flexDirection: 'row', alignItems: 'center', gap: 6 },
    userBadgeText: { fontSize: 13, color: '#cbd5e1', fontWeight: '500' },
    logoutBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingVertical: 6, paddingHorizontal: 10, borderRadius: 8, backgroundColor: 'rgba(239, 68, 68, 0.1)' },
    logoutText: { fontSize: 12, color: '#ef4444', fontWeight: '600' },
    mainLayout: { flex: 1, flexDirection: 'row' },
});