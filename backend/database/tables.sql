-- Create database if not exists
IF NOT EXISTS (SELECT * FROM sys.databases WHERE name = N'ProductivityAssistantDB')
BEGIN
    CREATE DATABASE ProductivityAssistantDB;
END
GO

USE ProductivityAssistantDB;
GO

--Drop existing tables in correct order
IF OBJECT_ID('dbo.project_plans', 'U') IS NOT NULL DROP TABLE dbo.project_plans;
IF OBJECT_ID('dbo.email_outgoing_attachments', 'U') IS NOT NULL DROP TABLE dbo.email_outgoing_attachments;
IF OBJECT_ID('dbo.email_outgoing', 'U') IS NOT NULL DROP TABLE dbo.email_outgoing;
IF OBJECT_ID('dbo.email_suggested_actions', 'U') IS NOT NULL DROP TABLE dbo.email_suggested_actions;
IF OBJECT_ID('dbo.email_reply_suggestions', 'U') IS NOT NULL DROP TABLE dbo.email_reply_suggestions;
IF OBJECT_ID('dbo.email_attachments', 'U') IS NOT NULL DROP TABLE dbo.email_attachments;
IF OBJECT_ID('dbo.emails', 'U') IS NOT NULL DROP TABLE dbo.emails;
IF OBJECT_ID('dbo.email_accounts', 'U') IS NOT NULL DROP TABLE dbo.email_accounts;
IF OBJECT_ID('dbo.calendar_events', 'U') IS NOT NULL DROP TABLE dbo.calendar_events;
IF OBJECT_ID('dbo.google_calendar_credentials', 'U') IS NOT NULL DROP TABLE dbo.google_calendar_credentials;
IF OBJECT_ID('dbo.user_memories', 'U') IS NOT NULL DROP TABLE dbo.user_memories;
IF OBJECT_ID('dbo.user_approvals', 'U') IS NOT NULL DROP TABLE dbo.user_approvals;
IF OBJECT_ID('dbo.execution_logs', 'U') IS NOT NULL DROP TABLE dbo.execution_logs;
IF OBJECT_ID('dbo.planner_steps', 'U') IS NOT NULL DROP TABLE dbo.planner_steps;
IF OBJECT_ID('dbo.workflows', 'U') IS NOT NULL DROP TABLE dbo.workflows;
IF OBJECT_ID('dbo.users', 'U') IS NOT NULL  DROP TABLE dbo.users;
GO

CREATE TABLE dbo.users (
    id UNIQUEIDENTIFIER PRIMARY KEY DEFAULT NEWID(),
    name NVARCHAR(100) NOT NULL,
    surname NVARCHAR(100) NOT NULL,
    email NVARCHAR(100) NOT NULL,
    phone_number NVARCHAR(100) NOT NULL,
    password_hash NVARCHAR(100) NOT NULL,
    created_at DATETIME2 NOT NULL DEFAULT SYSDATETIME(),
    updated_at DATETIME2 NOT NULL DEFAULT SYSDATETIME()
);
GO

CREATE TABLE dbo.workflows (
    id UNIQUEIDENTIFIER PRIMARY KEY DEFAULT NEWID(),
    user_id UNIQUEIDENTIFIER NOT NULL,
    raw_request NVARCHAR(MAX) NOT NULL,
    status NVARCHAR(50) NOT NULL DEFAULT 'pending',
    created_at DATETIME2 NOT NULL DEFAULT SYSDATETIME(),
    updated_at DATETIME2 NOT NULL DEFAULT SYSDATETIME(),
    CONSTRAINT FK_Workflows_Users FOREIGN KEY (user_id) REFERENCES dbo.users(id) ON DELETE CASCADE
);
GO

CREATE TABLE dbo.planner_steps (
    id UNIQUEIDENTIFIER PRIMARY KEY DEFAULT NEWID(),
    workflow_id UNIQUEIDENTIFIER NOT NULL,
    step_number INT NOT NULL,
    description NVARCHAR(MAX) NOT NULL,
    assigned_role NVARCHAR(50) NOT NULL,
    status NVARCHAR(50) NOT NULL DEFAULT 'pending',
    created_at DATETIME2 NOT NULL DEFAULT SYSDATETIME(),
    CONSTRAINT FK_PlannerSteps_Workflows FOREIGN KEY (workflow_id) REFERENCES dbo.workflows(id) ON DELETE CASCADE
);
GO

CREATE TABLE dbo.execution_logs (
    id UNIQUEIDENTIFIER PRIMARY KEY DEFAULT NEWID(),
    workflow_id UNIQUEIDENTIFIER NOT NULL,
    step_id UNIQUEIDENTIFIER NULL,
    agent_name NVARCHAR(50) NOT NULL,
    tool_name NVARCHAR(100) NOT NULL,
    input_payload NVARCHAR(MAX) NULL,
    output_payload NVARCHAR(MAX) NULL,
    latency_ms INT NULL,
    approx_cost FLOAT NULL,
    success BIT NOT NULL DEFAULT 1,
    timestamp DATETIME2 NOT NULL DEFAULT SYSDATETIME(),
    CONSTRAINT FK_ExecutionLogs_Workflows FOREIGN KEY (workflow_id) REFERENCES dbo.workflows(id) ON DELETE CASCADE,
    CONSTRAINT FK_ExecutionLogs_PlannerSteps FOREIGN KEY (step_id) REFERENCES dbo.planner_steps(id) ON DELETE NO ACTION
);
GO

CREATE TABLE dbo.user_approvals (
    id UNIQUEIDENTIFIER PRIMARY KEY DEFAULT NEWID(),
    workflow_id UNIQUEIDENTIFIER NOT NULL,
    action_type NVARCHAR(100) NOT NULL,
    action_payload NVARCHAR(MAX) NOT NULL,
    status NVARCHAR(50) NOT NULL DEFAULT 'pending_approval',
    decided_at DATETIME2 NULL,
    created_at DATETIME2 NOT NULL DEFAULT SYSDATETIME(),
    CONSTRAINT FK_UserApprovals_Workflows  FOREIGN KEY (workflow_id) REFERENCES dbo.workflows(id) ON DELETE CASCADE
);
GO

-- Adăugare tabelă pentru evenimente de calendar
IF OBJECT_ID('dbo.calendar_events', 'U') IS NOT NULL DROP TABLE dbo.calendar_events;
GO

CREATE TABLE dbo.calendar_events (
    id UNIQUEIDENTIFIER PRIMARY KEY DEFAULT NEWID(),
    user_id UNIQUEIDENTIFIER NOT NULL,
    workflow_id UNIQUEIDENTIFIER NULL,
    title NVARCHAR(200) NOT NULL,
    event_date NVARCHAR(10) NOT NULL,
    event_time NVARCHAR(20) NOT NULL,
    event_end_time NVARCHAR(5) NULL,
    google_event_id NVARCHAR(1024) NULL,
    created_at DATETIME2 NOT NULL DEFAULT SYSDATETIME(),
    updated_at DATETIME2 NOT NULL DEFAULT SYSDATETIME(),
    CONSTRAINT FK_CalendarEvents_Users FOREIGN KEY (user_id) REFERENCES dbo.users(id) ON DELETE CASCADE,
    CONSTRAINT FK_CalendarEvents_Workflows FOREIGN KEY (workflow_id) REFERENCES dbo.workflows(id) ON DELETE NO ACTION
);
GO

CREATE TABLE dbo.google_calendar_credentials (
    user_id UNIQUEIDENTIFIER NOT NULL PRIMARY KEY,
    google_email NVARCHAR(200) NULL,
    refresh_token NVARCHAR(2048) NOT NULL,
    calendar_id NVARCHAR(200) NOT NULL DEFAULT 'primary',
    created_at DATETIME2 NOT NULL DEFAULT SYSDATETIME(),
    updated_at DATETIME2 NOT NULL DEFAULT SYSDATETIME(),
    CONSTRAINT FK_GoogleCalendarCredentials_Users FOREIGN KEY (user_id) REFERENCES dbo.users(id) ON DELETE CASCADE
);
GO

CREATE TABLE dbo.user_memories (
    id UNIQUEIDENTIFIER PRIMARY KEY DEFAULT NEWID(),
    user_id UNIQUEIDENTIFIER NOT NULL,
    memory_type NVARCHAR(50) NOT NULL,
    [KEY] NVARCHAR(100) NOT NULL,
    value NVARCHAR(MAX) NOT NULL,
    is_deleted BIT NOT NULL DEFAULT 0,
    created_at DATETIME2 NOT NULL DEFAULT SYSDATETIME(),
    updated_at DATETIME2 NOT NULL DEFAULT SYSDATETIME(),
    expires_at DATETIME2 NULL,
    CONSTRAINT FK_UserMemories_Users  FOREIGN KEY (user_id) REFERENCES dbo.users(id) ON DELETE CASCADE
);
GO

-- ---------- Asistent Email (vezi și migrate_email_assistant.sql) ----------

IF OBJECT_ID('dbo.email_accounts', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.email_accounts (
        id UNIQUEIDENTIFIER PRIMARY KEY DEFAULT NEWID(),
        user_id UNIQUEIDENTIFIER NOT NULL,
        provider NVARCHAR(20) NOT NULL DEFAULT 'gmail',
        email_address NVARCHAR(200) NOT NULL,
        display_name NVARCHAR(200) NULL,
        refresh_token NVARCHAR(2048) NOT NULL,
        signature NVARCHAR(MAX) NULL,                 -- semnătura adăugată la răspunsurile generate
        sync_since DATETIME2 NULL,                    -- se sincronizează doar emailurile primite după această dată
        last_synced_at DATETIME2 NULL,
        created_at DATETIME2 NOT NULL DEFAULT SYSDATETIME(),
        updated_at DATETIME2 NOT NULL DEFAULT SYSDATETIME(),
        CONSTRAINT FK_EmailAccounts_Users FOREIGN KEY (user_id) REFERENCES dbo.users(id) ON DELETE CASCADE,
        CONSTRAINT UQ_EmailAccounts_User UNIQUE (user_id)   -- un singur cont de email per utilizator
    );
END;
GO

IF OBJECT_ID('dbo.emails', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.emails (
        id UNIQUEIDENTIFIER PRIMARY KEY DEFAULT NEWID(),
        user_id UNIQUEIDENTIFIER NOT NULL,
        account_id UNIQUEIDENTIFIER NOT NULL,
        workflow_id UNIQUEIDENTIFIER NULL,            -- workflow-ul în care a fost analizat (pentru execution_logs)
        provider_message_id NVARCHAR(200) NOT NULL,   -- ID-ul Gmail
        thread_id NVARCHAR(200) NULL,
        rfc_message_id NVARCHAR(998) NULL,            -- header-ul Message-ID (pentru In-Reply-To / References)
        references_header NVARCHAR(MAX) NULL,
        from_name NVARCHAR(200) NULL,
        from_email NVARCHAR(320) NOT NULL,
        reply_to NVARCHAR(320) NULL,
        to_recipients NVARCHAR(MAX) NULL,             -- JSON: [{"name","email"}]
        cc_recipients NVARCHAR(MAX) NULL,             -- JSON: [{"name","email"}]
        subject NVARCHAR(998) NULL,
        snippet NVARCHAR(500) NULL,
        body_text NVARCHAR(MAX) NULL,
        body_html NVARCHAR(MAX) NULL,
        received_at DATETIME2 NOT NULL,
        is_read BIT NOT NULL DEFAULT 0,
        is_starred BIT NOT NULL DEFAULT 0,
        has_attachments BIT NOT NULL DEFAULT 0,
        -- Analiza AI
        priority NVARCHAR(20) NOT NULL DEFAULT 'normal',      -- urgent | high | normal | low
        category NVARCHAR(50) NULL,
        status NVARCHAR(20) NOT NULL DEFAULT 'new',           -- new | needs_reply | no_reply_needed | replied | ignored | archived
        ai_summary NVARCHAR(MAX) NULL,
        importance_reason NVARCHAR(500) NULL,
        reply_deadline NVARCHAR(10) NULL,                      -- DD-MM-YYYY, dacă emailul cere răspuns până la o dată
        analyzed_at DATETIME2 NULL,
        analysis_error NVARCHAR(500) NULL,
        created_at DATETIME2 NOT NULL DEFAULT SYSDATETIME(),
        updated_at DATETIME2 NOT NULL DEFAULT SYSDATETIME(),
        CONSTRAINT FK_Emails_Users FOREIGN KEY (user_id) REFERENCES dbo.users(id) ON DELETE CASCADE,
        -- NO ACTION: SQL Server nu permite două căi de cascadă spre users (users -> email_accounts -> emails)
        CONSTRAINT FK_Emails_Accounts FOREIGN KEY (account_id) REFERENCES dbo.email_accounts(id) ON DELETE NO ACTION,
        CONSTRAINT FK_Emails_Workflows FOREIGN KEY (workflow_id) REFERENCES dbo.workflows(id) ON DELETE NO ACTION,
        CONSTRAINT UQ_Emails_ProviderMessage UNIQUE (account_id, provider_message_id)
    );
    CREATE INDEX IX_Emails_User_Received ON dbo.emails(user_id, received_at DESC);
    CREATE INDEX IX_Emails_User_Status ON dbo.emails(user_id, status);
END;
GO

IF OBJECT_ID('dbo.email_attachments', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.email_attachments (
        id UNIQUEIDENTIFIER PRIMARY KEY DEFAULT NEWID(),
        email_id UNIQUEIDENTIFIER NOT NULL,
        provider_attachment_id NVARCHAR(1024) NOT NULL,
        filename NVARCHAR(500) NOT NULL,
        mime_type NVARCHAR(200) NULL,
        size_bytes INT NULL,
        CONSTRAINT FK_EmailAttachments_Emails FOREIGN KEY (email_id) REFERENCES dbo.emails(id) ON DELETE CASCADE
    );
END;
GO

IF OBJECT_ID('dbo.email_reply_suggestions', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.email_reply_suggestions (
        id UNIQUEIDENTIFIER PRIMARY KEY DEFAULT NEWID(),
        email_id UNIQUEIDENTIFIER NOT NULL,
        tone NVARCHAR(50) NOT NULL,
        body NVARCHAR(MAX) NOT NULL,
        created_at DATETIME2 NOT NULL DEFAULT SYSDATETIME(),
        CONSTRAINT FK_EmailReplySuggestions_Emails FOREIGN KEY (email_id) REFERENCES dbo.emails(id) ON DELETE CASCADE
    );
END;
GO

IF OBJECT_ID('dbo.email_suggested_actions', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.email_suggested_actions (
        id UNIQUEIDENTIFIER PRIMARY KEY DEFAULT NEWID(),
        email_id UNIQUEIDENTIFIER NOT NULL,
        action_type NVARCHAR(20) NOT NULL,            -- calendar | task | reminder
        label NVARCHAR(300) NOT NULL,
        payload NVARCHAR(MAX) NULL,                   -- JSON: {title, date, start_time, end_time} pentru calendar
        status NVARCHAR(20) NOT NULL DEFAULT 'suggested',  -- suggested | done | dismissed | failed
        result NVARCHAR(MAX) NULL,                    -- JSON: ex. {"event_id": ...} sau mesajul de eroare
        decided_at DATETIME2 NULL,
        created_at DATETIME2 NOT NULL DEFAULT SYSDATETIME(),
        CONSTRAINT FK_EmailSuggestedActions_Emails FOREIGN KEY (email_id) REFERENCES dbo.emails(id) ON DELETE CASCADE
    );
END;
GO

IF OBJECT_ID('dbo.email_outgoing', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.email_outgoing (
        id UNIQUEIDENTIFIER PRIMARY KEY DEFAULT NEWID(),
        user_id UNIQUEIDENTIFIER NOT NULL,
        email_id UNIQUEIDENTIFIER NULL,               -- emailul la care se răspunde / care se redirecționează
        mode NVARCHAR(20) NOT NULL DEFAULT 'reply',   -- reply | reply_all | forward | new
        to_recipients NVARCHAR(MAX) NOT NULL,         -- JSON: ["a@x.ro", ...]
        cc_recipients NVARCHAR(MAX) NULL,
        bcc_recipients NVARCHAR(MAX) NULL,
        subject NVARCHAR(998) NOT NULL,
        body NVARCHAR(MAX) NOT NULL,
        include_original_attachments BIT NOT NULL DEFAULT 0,  -- la forward: retrimite atașamentele originale
        suggestion_id UNIQUEIDENTIFIER NULL,          -- sugestia AI de la care a pornit (pentru metrici)
        status NVARCHAR(20) NOT NULL DEFAULT 'draft', -- draft | sent | failed
        provider_message_id NVARCHAR(200) NULL,
        error NVARCHAR(1000) NULL,
        sent_at DATETIME2 NULL,
        created_at DATETIME2 NOT NULL DEFAULT SYSDATETIME(),
        updated_at DATETIME2 NOT NULL DEFAULT SYSDATETIME(),
        CONSTRAINT FK_EmailOutgoing_Users FOREIGN KEY (user_id) REFERENCES dbo.users(id) ON DELETE CASCADE,
        CONSTRAINT FK_EmailOutgoing_Emails FOREIGN KEY (email_id) REFERENCES dbo.emails(id) ON DELETE NO ACTION
    );
END;
GO

IF OBJECT_ID('dbo.email_outgoing_attachments', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.email_outgoing_attachments (
        id UNIQUEIDENTIFIER PRIMARY KEY DEFAULT NEWID(),
        outgoing_id UNIQUEIDENTIFIER NOT NULL,
        filename NVARCHAR(500) NOT NULL,
        mime_type NVARCHAR(200) NOT NULL,
        size_bytes INT NOT NULL,
        content VARBINARY(MAX) NOT NULL,
        created_at DATETIME2 NOT NULL DEFAULT SYSDATETIME(),
        CONSTRAINT FK_EmailOutgoingAttachments_Outgoing FOREIGN KEY (outgoing_id) REFERENCES dbo.email_outgoing(id) ON DELETE CASCADE
    );
END;
GO

-- ---------- Get My Project Done (vezi și migrate_project_plans.sql) ----------
IF OBJECT_ID('dbo.project_plans', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.project_plans (
        id UNIQUEIDENTIFIER PRIMARY KEY DEFAULT NEWID(),
        user_id UNIQUEIDENTIFIER NOT NULL,
        workflow_id UNIQUEIDENTIFIER NOT NULL,
        title NVARCHAR(200) NOT NULL,
        description NVARCHAR(MAX) NOT NULL,
        deadline NVARCHAR(10) NOT NULL,             -- DD-MM-YYYY
        preferences NVARCHAR(MAX) NULL,             -- JSON
        plan_json NVARCHAR(MAX) NULL,               -- JSON: planul curent (draft)
        messages NVARCHAR(MAX) NULL,                -- JSON: conversația cu agentul
        status NVARCHAR(20) NOT NULL DEFAULT 'draft', -- draft | approved
        approved_at DATETIME2 NULL,
        created_at DATETIME2 NOT NULL DEFAULT SYSDATETIME(),
        updated_at DATETIME2 NOT NULL DEFAULT SYSDATETIME(),
        CONSTRAINT FK_ProjectPlans_Users FOREIGN KEY (user_id) REFERENCES dbo.users(id) ON DELETE CASCADE,
        CONSTRAINT FK_ProjectPlans_Workflows FOREIGN KEY (workflow_id) REFERENCES dbo.workflows(id) ON DELETE NO ACTION
    );
END
GO
