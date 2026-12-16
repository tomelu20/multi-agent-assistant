const API_URL = 'http://127.0.0.1:8000/api';
const CALENDAR_API_URL = process.env.EXPO_PUBLIC_API_URL || 'http://127.0.0.1:8000';

const buildAuthHeaders = (accessToken, extraHeaders = {}) => {
    const headers = { ...extraHeaders };
    if (accessToken) {
        headers.Authorization = `Bearer ${accessToken}`;
    }
    return headers;
};

export const api = {
    async getChats(userId) {
        const url = userId ? `${API_URL}/chats?user_id=${userId}` : `${API_URL}/chats`;
        const res = await fetch(url);
        return res.json();
    },

    async getChatMessages(chatId) {
        const res = await fetch(`${API_URL}/chats/${chatId}/messages`);
        return res.json();
    },

    async createChat(userId, rawRequest = "Chat Nou", file = null) {
        const res = await fetch(`${API_URL}/chats?user_id=${userId}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ raw_request: rawRequest, file })
        });
        return res.json();
    },

    async sendMessage(chatId, text, file = null) {
        const res = await fetch(`${API_URL}/chats/${chatId}/messages`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ raw_request: text, file })
        });
        return res.json();
    },

    async approveAction(chatId, approvalId = null) {
        const query = approvalId ? `?approval_id=${approvalId}` : '';
        const res = await fetch(`${API_URL}/chats/${chatId}/approve${query}`, {
            method: 'POST'
        });
        return res.json();
    },

    async rejectAction(chatId, approvalId = null) {
        const query = approvalId ? `?approval_id=${approvalId}` : '';
        const res = await fetch(`${API_URL}/chats/${chatId}/reject${query}`, {
            method: 'POST'
        });
        return res.json();
    },

    async getCalendarEvents(accessToken) {
        const res = await fetch(`${CALENDAR_API_URL}/calendar/events`, {
            headers: buildAuthHeaders(accessToken),
        });
        const data = await res.json();
        if (!res.ok) {
            throw new Error(data.detail || 'Evenimentele nu au putut fi încărcate.');
        }
        return data;
    },

    async createCalendarEvent(accessToken, eventData) {
        const res = await fetch(`${CALENDAR_API_URL}/calendar/events`, {
            method: 'POST',
            headers: buildAuthHeaders(accessToken, {
                'Content-Type': 'application/json',
            }),
            body: JSON.stringify(eventData),
        });
        const data = await res.json();
        if (!res.ok) {
            throw new Error(data.detail || 'Evenimentul nu a putut fi salvat.');
        }
        return data;
    },

    async deleteCalendarEvent(accessToken, eventId) {
        const res = await fetch(`${CALENDAR_API_URL}/calendar/events/${eventId}`, {
            method: 'DELETE',
            headers: buildAuthHeaders(accessToken),
        });
        const data = await res.json();
        if (!res.ok) {
            throw new Error(data.detail || 'Evenimentul nu a putut fi șters.');
        }
        return data;
    },

    // --- GOOGLE CALENDAR SYNC (JWT) ---
    async getGoogleCalendarStatus(accessToken) {
        const res = await fetch(`${CALENDAR_API_URL}/calendar/google/status`, {
            headers: buildAuthHeaders(accessToken),
        });
        const data = await res.json();
        if (!res.ok) {
            throw new Error(data.detail || 'Starea Google Calendar nu a putut fi verificată.');
        }
        return data;
    },

    async connectGoogleCalendar(accessToken, code) {
        const res = await fetch(`${CALENDAR_API_URL}/calendar/google/connect`, {
            method: 'POST',
            headers: buildAuthHeaders(accessToken, { 'Content-Type': 'application/json' }),
            body: JSON.stringify({ code }),
        });
        const data = await res.json();
        if (!res.ok) {
            throw new Error(data.detail || 'Google Calendar nu a putut fi conectat.');
        }
        return data;
    },

    async syncGoogleCalendar(accessToken) {
        const res = await fetch(`${CALENDAR_API_URL}/calendar/google/sync`, {
            method: 'POST',
            headers: buildAuthHeaders(accessToken),
        });
        const data = await res.json();
        if (!res.ok) {
            throw new Error(data.detail || 'Sincronizarea cu Google Calendar a eșuat.');
        }
        return data;
    },

    async disconnectGoogleCalendar(accessToken) {
        const res = await fetch(`${CALENDAR_API_URL}/calendar/google/connect`, {
            method: 'DELETE',
            headers: buildAuthHeaders(accessToken),
        });
        const data = await res.json();
        if (!res.ok) {
            throw new Error(data.detail || 'Google Calendar nu a putut fi deconectat.');
        }
        return data;
    },

    // --- USER MEMORIES & PREFERENCES (JWT) ---
    async getMemories(accessToken, memoryType = null) {
        const query = memoryType ? `?memory_type=${encodeURIComponent(memoryType)}` : '';
        const res = await fetch(`${API_URL}/memories/${query}`, {
            headers: buildAuthHeaders(accessToken),
        });
        const data = await res.json();
        if (!res.ok) {
            throw new Error(data.detail || 'Memoriile nu au putut fi încărcate.');
        }
        return data;
    },

    async saveMemory(accessToken, { memory_type, KEY, value, expires_in_days = null }) {
        const res = await fetch(`${API_URL}/memories/`, {
            method: 'POST',
            headers: buildAuthHeaders(accessToken, {
                'Content-Type': 'application/json',
            }),
            body: JSON.stringify({ memory_type, KEY, value, expires_in_days }),
        });
        const data = await res.json();
        if (!res.ok) {
            throw new Error(data.detail || 'Intrarea în memorie nu a putut fi salvată.');
        }
        return data;
    },

    async deleteMemory(accessToken, memoryId) {
        const res = await fetch(`${API_URL}/memories/${memoryId}`, {
            method: 'DELETE',
            headers: buildAuthHeaders(accessToken),
        });
        const data = await res.json();
        if (!res.ok) {
            throw new Error(data.detail || 'Intrarea nu a putut fi ștearsă.');
        }
        return data;
    },

    async clearShortTermMemories(accessToken) {
        const res = await fetch(`${API_URL}/memories/short-term`, {
            method: 'DELETE',
            headers: buildAuthHeaders(accessToken),
        });
        const data = await res.json();
        if (!res.ok) {
            throw new Error(data.detail || 'Memoria pe termen scurt nu a putut fi resetată.');
        }
        return data;
    }
};