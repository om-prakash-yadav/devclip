# Google Calendar in DevClip

Open **Settings → Calendar**. Click **Preview** to try a desktop reminder without connecting an account.

## Connect in the v0.2.1 Windows release · Beta

The official installers include the DevClip Desktop OAuth client. No Google Cloud project or JSON download is needed. Google verification for event access is pending. Google may display an unverified-app warning, limit new connections or block access for managed accounts. If you are unsure, cancel and use Preview. The rest of DevClip works without Calendar.

1. Choose **Connect Google**, select your account in the system browser and review the calendar list and event permissions. Both are read-only.
2. After granting access, return to Settings and check the last sync. Open **Events** in the bar for the seven-day agenda.
3. If Google rejects the connection, check your organization’s policy or try again after verification. An expired session can be reconnected in Settings.

[Read the privacy policy](https://devclip-two.vercel.app/privacy.html#calendar).

## Older releases and custom builds

If the button says **Choose client JSON**, this build needs a Google OAuth client first.

1. Select or create a project in [Google Cloud Console](https://console.cloud.google.com/). Enable the [Google Calendar API](https://console.cloud.google.com/apis/library/calendar-json.googleapis.com).
2. In [Google Auth Platform](https://console.cloud.google.com/auth/overview), configure branding and audience. For a personal external project in testing, add your Google email under **Audience → Test users**. Under **Data Access**, add the two read-only scopes `calendar.calendarlist.readonly` and `calendar.events.readonly`.
3. Under [Clients](https://console.cloud.google.com/auth/clients), create a **Desktop app** client. Download its JSON. Keep the file private and outside the repository.
4. Click **Choose client JSON**, select that file, and sign in with Google in the browser. Grant both read-only permissions. Return to **Settings → Calendar** to see the last sync and up to eight upcoming events.

For projects in Testing, Google may require weekly sign-in. For a distributed build, the developer can set `DEVCLIP_GOOGLE_CLIENT_ID` and `DEVCLIP_GOOGLE_CLIENT_SECRET` at compile time using a Desktop client. Desktop clients are public. Anyone can recover the desktop values from a distributed binary. Never embed a confidential web server client, personal access token or refresh token. Follow [Google's desktop OAuth guidance](https://developers.google.com/identity/protocols/oauth2/native-app) and complete applicable verification before distribution.

## Reminders

Keep DevClip running in the system tray. DevClip checks the next seven days every two minutes. By default it checks the primary calendar. **Include other calendars** adds calendars selected in Google Calendar that expose event details. Recurring events appear as individual occurrences. Declined and cancelled events are skipped.

Choose a lead time from zero to 60 minutes. All-day reminders use 9 AM in the calendar's time zone. Alerts appear on the primary display for about 30 seconds. If several events are due, scroll the alert. Closing DevClip or putting Windows to sleep stops delivery. A new event created just before its start may not sync in time.

Turning off **Desktop reminders** silences alerts but keeps the agenda synced. **Disconnect** removes local credentials and requests revocation from Google. If offline, remove access in [Google Account connections](https://myaccount.google.com/connections).

DevClip stores the refresh token and Desktop client in the OS credential store. Event titles and calendar names are held in memory. The local database stores preferences, hashes of reminded occurrences and their start times for duplicate prevention. The calendar does not feed clipboard history or AI requests.
