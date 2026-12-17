-- Get My Project Done: proiecte planificate de agentul Maestro (sesiuni aprobate -> calendar).
-- Tabela este creată automat și la pornirea backend-ului (main.py), dacă lipsește.
USE ProductivityAssistantDB;
GO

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
