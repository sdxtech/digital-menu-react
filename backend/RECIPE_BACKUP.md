# Recipe backup configuration

Run the persistent NestJS backend with MongoDB and Redis available. The backup worker is disabled on Vercel. Add these values to the backend process environment or the deployment's backend environment configuration.

```dotenv
BACKUP_SMTP_HOST=smtp.example.com
BACKUP_SMTP_PORT=465
BACKUP_SMTP_SECURE=true
BACKUP_SMTP_USER=backup@example.com
BACKUP_SMTP_PASSWORD=your-mailbox-password
BACKUP_SMTP_FROM=SPICES <backup@example.com>
```

For STARTTLS use port 587 and `BACKUP_SMTP_SECURE=false`. Use your provider's supported authentication credentials. Restart the backend after changing the environment.

Open **Superadmin → Backup Configuration** and use **Scheduled Backup** to enter the recipient, sites, frequency and time. Choose Daily, Weekly with a weekday, or Monthly with a day of month. All times use Asia/Jakarta (WIB). Monthly dates beyond the end of a shorter month run on its last day. Existing settings default to Daily at 00:00 WIB. Enable scheduled backup and save. The worker checks the saved schedule every minute, so changes take effect without restarting the backend. All approved recipes including inactive recipes are exported. Drafts and deleted recipes are excluded. Each email carries at most one 3 MiB Excel attachment, with additional files split between complete recipes. Empty sites are listed in the email summary.

Use the separate **Send Backup Now** card to queue an immediate backup with its own recipient and site selection. Manual backup works with the schedule disabled. Each click creates a separate run and its own retry state. The page refreshes delivery status automatically. Use **Save settings** in the **Scheduled Backup** card to persist schedule changes.

The worker retries failures four times with exponential backoff. Prepared attachments are stored in MongoDB until successful delivery. Completed parts are skipped on retry and deleted after the run succeeds. The last run and any error are visible on the settings page. Failed run attachments remain available in MongoDB for investigation. SMTP acceptance followed by a process crash before recording success can cause a repeated email on retry.

Excel restores fields supported by Bulk Recipe Import. Photos, approval history, recipe identifiers and active status are outside that format. Import still validates current material and unit reference data, so changed reference data can produce import warnings.

Deployment verification requires a configured SMTP mailbox and a test recipient. Check the next scheduled run in the page, open its attachment, and import it into a test site before relying on the backup for recovery.
