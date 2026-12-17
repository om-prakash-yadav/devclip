# Google Calendar in DevClip

Open **Settings → Calendar**. Click **Preview** to try a desktop reminder without connecting an account.

## Connect

If the button says **Connect Google**, click it and approve read-only calendar list and event access in your browser.

If the button says **Choose client JSON**, this build needs a Google OAuth client first.

1. Select or create a project in [Google Cloud Console](https://console.cloud.google.com/). Enable the [Google Calendar API](https://console.cloud.google.com/apis/library/calendar-json.googleapis.com).
2. In [Google Auth Platform](https://console.cloud.google.com/auth/overview), configure branding and audience. For a personal external project in testing, add your Google email under **Audience → Test users**. Under **Data Access**, add the two read-only scopes `calendar.calendarlist.readonly` and `calendar.events.readonly`.
3. Under [Clients](https://console.cloud.google.com/auth/clients), create a **Desktop app** client. Download its JSON. Keep the file private and outside the repository.
4. Click **Choose client JSON**, select that file, and sign in with Google in the browser. Grant both read-only permissions. Return to **Settings → Calendar** to see the last sync and up to eight upcoming events.

If Google expires the grant, reconnect. OAuth projects in testing may require repeated sign-in. For a distributed build, the developer can set `DEVCLIP_GOOGLE_CLIENT_ID` and `DEVCLIP_GOOGLE_CLIENT_SECRET` at compile time using a Desktop client. Do not embed a confidential web server client. Follow [Google's desktop OAuth guidance](https://developers.google.com/identity/protocols/oauth2/native-app) and complete applicable verification before distribution.

## Reminders

Keep DevClip running in the system tray. DevClip checks the next seven days every two minutes. By default it checks the primary calendar. **Include other calendars** adds calendars selected in Google Calendar that expose event details. Recurring events appear as individual occurrences. Declined and cancelled events are skipped.

Choose a lead time from zero to 60 minutes. All-day reminders use 9 AM in the calendar's time zone. Alerts appear on the primary display for about 30 seconds. If several events are due, scroll the alert. Closing DevClip or putting Windows to sleep stops delivery. A new event created just before its start may not sync in time.

Turning off **Desktop reminders** silences alerts but keeps the agenda synced. **Disconnect** removes local credentials and requests revocation from Google. If offline, remove access in [Google Account connections](https://myaccount.google.com/connections).

DevClip stores the refresh token and Desktop client in the OS credential store. Event titles and calendar names are held in memory. The local database stores preferences, hashes of reminded occurrences and their start times for duplicate prevention. The calendar does not feed clipboard history or AI requests.
