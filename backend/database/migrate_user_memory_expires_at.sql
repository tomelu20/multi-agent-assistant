-- Memoria pe termen scurt expiră automat: expires_at NULL = nu expiră (memoria pe termen lung).
IF COL_LENGTH('dbo.user_memories', 'expires_at') IS NULL
BEGIN
    ALTER TABLE dbo.user_memories
    ADD expires_at DATETIME2 NULL;
END;
GO
