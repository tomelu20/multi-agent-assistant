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

    // --- EMAIL ASSISTANT (JWT) ---
    async _emailRequest(accessToken, path, { method = 'GET', body, fallbackError } = {}) {
        const res = await fetch(`${API_URL}/emails${path}`, {
            method,
            headers: buildAuthHeaders(accessToken, body ? { 'Content-Type': 'application/json' } : {}),
            body: body ? JSON.stringify(body) : undefined,
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
            const detail = Array.isArray(data.detail) ? data.detail.map(d => d.msg).join('; ') : data.detail;
            throw new Error(detail || fallbackError || 'Cererea către asistentul de email a eșuat.');
        }
        return data;
    },

    getEmailAccount(accessToken) {
        return api._emailRequest(accessToken, '/account');
    },
    connectEmailAccount(accessToken, code) {
        return api._emailRequest(accessToken, '/account/connect', { method: 'POST', body: { code }, fallbackError: 'Gmail nu a putut fi conectat.' });
    },
    updateEmailAccount(accessToken, { signature }) {
        return api._emailRequest(accessToken, '/account', { method: 'PATCH', body: { signature } });
    },
    disconnectEmailAccount(accessToken) {
        return api._emailRequest(accessToken, '/account', { method: 'DELETE' });
    },
    syncEmails(accessToken, analyze = true) {
        return api._emailRequest(accessToken, `/sync?analyze=${analyze}`, { method: 'POST', fallbackError: 'Sincronizarea a eșuat.' });
    },
    getEmails(accessToken, { filter = 'ALL', q = '', limit = 200, offset = 0 } = {}) {
        const params = new URLSearchParams({ filter, limit: String(limit), offset: String(offset) });
        if (q) params.set('q', q);
        return api._emailRequest(accessToken, `?${params.toString()}`);
    },
    getEmailStats(accessToken) {
        return api._emailRequest(accessToken, '/stats');
    },
    getEmail(accessToken, emailId) {
        return api._emailRequest(accessToken, `/${emailId}`);
    },
    // changes: { status, priority, category, is_read, is_starred }
    updateEmail(accessToken, emailId, changes) {
        return api._emailRequest(accessToken, `/${emailId}`, { method: 'PATCH', body: changes });
    },
    reanalyzeEmail(accessToken, emailId) {
        return api._emailRequest(accessToken, `/${emailId}/analyze`, { method: 'POST' });
    },
    generateEmailReply(accessToken, emailId, { tone = 'Formal', instructions = '', mode = 'reply' } = {}) {
        return api._emailRequest(accessToken, `/${emailId}/replies/generate`, { method: 'POST', body: { tone, instructions, mode }, fallbackError: 'Răspunsul nu a putut fi generat.' });
    },
    /* compose: { mode: 'reply'|'reply_all'|'forward', to: [], cc: [], bcc: [], subject, body,
     *            quote_original, include_original_attachments,
     *            attachments: [{ filename, mime_type, content_base64 }],
     *            keep_attachment_ids: [], suggestion_id, draft_id } */
    saveEmailDraft(accessToken, emailId, compose) {
        return api._emailRequest(accessToken, `/${emailId}/drafts`, { method: 'POST', body: compose, fallbackError: 'Draftul nu a putut fi salvat.' });
    },
    deleteEmailDraft(accessToken, draftId) {
        return api._emailRequest(accessToken, `/drafts/${draftId}`, { method: 'DELETE' });
    },
    sendEmail(accessToken, emailId, compose) {
        return api._emailRequest(accessToken, `/${emailId}/send`, { method: 'POST', body: compose, fallbackError: 'Emailul nu a putut fi trimis.' });
    },
    executeEmailAction(accessToken, emailId, actionId, overrides = null) {
        return api._emailRequest(accessToken, `/${emailId}/actions/${actionId}/execute`, { method: 'POST', body: overrides || undefined });
    },
    dismissEmailAction(accessToken, emailId, actionId) {
        return api._emailRequest(accessToken, `/${emailId}/actions/${actionId}/dismiss`, { method: 'POST' });
    },
    async downloadEmailAttachment(accessToken, emailId, attachmentId) {
        const res = await fetch(`${API_URL}/emails/${emailId}/attachments/${attachmentId}`, {
            headers: buildAuthHeaders(accessToken),
        });
        if (!res.ok) {
            const data = await res.json().catch(() => ({}));
            throw new Error(data.detail || 'Atașamentul nu a putut fi descărcat.');
        }
        return res.blob();
    },

    // --- AGENȚI: modelul Claude al fiecărui agent (din .env-ul backend-ului) ---
    async getAgentsInfo() {
        const res = await fetch(`${API_URL}/agents`);
        if (!res.ok) throw new Error('Informațiile despre agenți nu au putut fi încărcate.');
        return res.json();
    },

    // --- GET MY PROJECT DONE (Maestro, JWT) ---
    async _projectRequest(accessToken, path = '', { method = 'GET', body, fallbackError } = {}) {
        const res = await fetch(`${API_URL}/projects${path}`, {
            method,
            headers: buildAuthHeaders(accessToken, body ? { 'Content-Type': 'application/json' } : {}),
            body: body ? JSON.stringify(body) : undefined,
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
            const detail = Array.isArray(data.detail) ? data.detail.map(d => d.msg).join('; ') : data.detail;
            throw new Error(detail || fallbackError || 'Cererea către planificatorul de proiecte a eșuat.');
        }
        return data;
    },
    getProjects(accessToken) {
        return api._projectRequest(accessToken, '');
    },
    getProject(accessToken, projectId) {
        return api._projectRequest(accessToken, `/${projectId}`);
    },
    /* project: { title, description, deadline: 'DD-MM-YYYY', estimated_hours, session_minutes,
     *            window_start, window_end, weekends, notes } */
    createProject(accessToken, project) {
        return api._projectRequest(accessToken, '', { method: 'POST', body: project, fallbackError: 'Proiectul nu a putut fi creat.' });
    },
    updateProject(accessToken, projectId, changes) {
        return api._projectRequest(accessToken, `/${projectId}`, { method: 'PATCH', body: changes });
    },
    sendProjectMessage(accessToken, projectId, text) {
        return api._projectRequest(accessToken, `/${projectId}/messages`, { method: 'POST', body: { text }, fallbackError: 'Mesajul nu a putut fi trimis.' });
    },
    approveProjectPlan(accessToken, projectId) {
        return api._projectRequest(accessToken, `/${projectId}/approve`, { method: 'POST', fallbackError: 'Planul nu a putut fi aprobat.' });
    },
    reopenProject(accessToken, projectId) {
        return api._projectRequest(accessToken, `/${projectId}/reopen`, { method: 'POST' });
    },
    deleteProject(accessToken, projectId, deleteEvents = false) {
        return api._projectRequest(accessToken, `/${projectId}?delete_events=${deleteEvents}`, { method: 'DELETE' });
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