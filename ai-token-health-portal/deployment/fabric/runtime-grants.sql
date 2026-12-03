-- MANUAL, SCOPED ADMIN STEP. Never executed automatically by the installer/CLI.
-- First approve the runtime SP group tenant setting and grant SQL-item Read
-- using the enterprise-SP OBJECT ID. SQL SID below uses APPLICATION/CLIENT ID.
-- Replace all placeholders; select the verified target database explicitly.
DECLARE @ExpectedDatabase SYSNAME = N'<sqlDatabase from verified deployment>';
DECLARE @RuntimeUser NVARCHAR(4000) = N'<runtime SQL user name>';
DECLARE @ClientId UNIQUEIDENTIFIER = TRY_CONVERT(UNIQUEIDENTIFIER, N'<runtime application/client ID>');
DECLARE @GrantBusinessConfiguration BIT = 0;
IF @ClientId IS NULL OR @RuntimeUser LIKE N'<%' OR LEN(@RuntimeUser) NOT BETWEEN 1 AND 128
   OR DB_NAME() <> @ExpectedDatabase
    THROW 50001, 'Supply the explicit verified database, runtime SQL user and APPLICATION/CLIENT ID.', 1;
IF OBJECT_ID('dbo.alert_rules', 'U') IS NULL OR OBJECT_ID('dbo.alert_events', 'U') IS NULL
   OR OBJECT_ID('dbo.alert_observations', 'U') IS NULL OR OBJECT_ID('dbo.alert_evaluations', 'U') IS NULL
    THROW 50002, 'Initialize the included alerts.sql schema before runtime grants.', 1;
DECLARE @Sid VARBINARY(16) = CONVERT(VARBINARY(16), @ClientId);
DECLARE @SidLiteral VARCHAR(34) = CONVERT(VARCHAR(34), @Sid, 1);
DECLARE @QuotedUser NVARCHAR(258) = QUOTENAME(@RuntimeUser);
BEGIN TRY
    BEGIN TRANSACTION;
    IF DATABASE_PRINCIPAL_ID(@RuntimeUser) IS NULL
        EXEC(N'CREATE USER ' + @QuotedUser + N' WITH SID = ' + @SidLiteral + N', TYPE = E;');
    ELSE IF EXISTS (SELECT 1 FROM sys.database_principals
                    WHERE name = @RuntimeUser AND (sid <> @Sid OR type <> 'E'))
        THROW 50003, 'Existing runtime SQL user has a different SID or type; nothing was replaced.', 1;
    EXEC(N'GRANT SELECT, INSERT, UPDATE, DELETE ON OBJECT::dbo.alert_rules TO ' + @QuotedUser + N';');
    EXEC(N'GRANT SELECT, INSERT ON OBJECT::dbo.alert_events TO ' + @QuotedUser + N';');
    EXEC(N'GRANT SELECT, INSERT, UPDATE, DELETE ON OBJECT::dbo.alert_observations TO ' + @QuotedUser + N';');
    EXEC(N'GRANT SELECT, INSERT, DELETE ON OBJECT::dbo.alert_evaluations TO ' + @QuotedUser + N';');
    IF @GrantBusinessConfiguration = 1
    BEGIN
        IF OBJECT_ID('dbo.business_configuration', 'U') IS NULL OR OBJECT_ID('dbo.business_configuration_audit', 'U') IS NULL
            THROW 50004, 'Initialize business-configuration.sql before its explicit object grants.', 1;
        EXEC(N'GRANT SELECT, INSERT, UPDATE ON OBJECT::dbo.business_configuration TO ' + @QuotedUser + N';');
        EXEC(N'GRANT SELECT, INSERT ON OBJECT::dbo.business_configuration_audit TO ' + @QuotedUser + N';');
    END;
    COMMIT TRANSACTION;
END TRY
BEGIN CATCH
    IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
    THROW;
END CATCH;
