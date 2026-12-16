-- Sincronizare cu Google Calendar:
--   * calendar_events.google_event_id  -> ID-ul evenimentului corespondent din Google Calendar
--   * google_calendar_credentials       -> refresh token-ul OAuth al fiecărui utilizator conectat

IF COL_LENGTH('dbo.calendar_events', 'google_event_id') IS NULL
BEGIN
    ALTER TABLE dbo.calendar_events
    ADD google_event_id NVARCHAR(1024) NULL;
END;
GO

IF OBJECT_ID('dbo.google_calendar_credentials', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.google_calendar_credentials (
        user_id UNIQUEIDENTIFIER NOT NULL PRIMARY KEY,
        google_email NVARCHAR(200) NULL,
        refresh_token NVARCHAR(2048) NOT NULL,
        calendar_id NVARCHAR(200) NOT NULL DEFAULT 'primary',
        created_at DATETIME2 NOT NULL DEFAULT SYSDATETIME(),
        updated_at DATETIME2 NOT NULL DEFAULT SYSDATETIME(),
        CONSTRAINT FK_GoogleCalendarCredentials_Users FOREIGN KEY (user_id) REFERENCES dbo.users(id) ON DELETE CASCADE
    );
END;
GO
