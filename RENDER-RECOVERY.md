# Render production history

The last known Render Node deploy was 001e2a92138850a96bcefa095e70d3b4bf39031e. The 24 November 2026 Cloudflare migration on GitHub main, 8f72d6642bfaded2501ec11c88b8ce62e850f47c, is a root commit with no parent. Render still ran the Node build and reported Not Found when reading the backup path absent from main. Commit metadata does not establish who pushed the replacement.

On 15 December 2026, the service restored the backup path on main through sync commits 6693dd1 and 20f59dd. The verified backup at 20f59dd contained 46 successful send records. The Render production branch retains the original Node ancestry, while main retains the Cloudflare migration and sync history.

Customer mail is paused unless RECOVERY_RESUME_AFTER is set to a valid reached timestamp. Set it to the actual cutover timestamp so old checkouts remain ineligible. A paused startup logs only aggregate dry-run results. RECOVERY_TEST_RECIPIENT restricts test messages to the configured internal address.
