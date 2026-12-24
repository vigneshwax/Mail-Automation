/**
 * HRVerse — Optional Google Apps Script Daily Follow-Up Trigger
 *
 * Automated reminders do NOT run on the server when the browser is closed.
 * To receive daily overdue follow-up alerts inside the HRVerse Notifications sheet:
 *
 * 1. Open your "HRVerse Database" spreadsheet in Google Sheets.
 * 2. Go to Extensions -> Apps Script.
 * 3. Paste this file into Code.gs and save.
 * 4. Click Triggers (clock icon) -> Add Trigger:
 *    - Function: checkOverdueFollowUps
 *    - Event source: Time-driven
 *    - Type: Day timer (e.g., 8am to 9am)
 * 5. Authorize once when prompted by Google.
 */

function checkOverdueFollowUps() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var fuSheet = ss.getSheetByName('Follow_Up_Reminders');
  var notifSheet = ss.getSheetByName('Notifications');
  if (!fuSheet || !notifSheet) {
    Logger.log('HRVerse sheets not found.');
    return;
  }

  var todayIso = Utilities.formatDate(new Date(), Session.getScriptTimeZone() || 'Asia/Kolkata', 'yyyy-MM-dd');
  var fuValues = fuSheet.getDataRange().getValues();
  if (fuValues.length <= 1) return;

  var headers = fuValues[0];
  var col = {};
  for (var h = 0; h < headers.length; h++) {
    col[String(headers[h]).trim()] = h;
  }

  var notifValues = notifSheet.getDataRange().getValues();
  var existingKeys = {};
  for (var n = 1; n < notifValues.length; n++) {
    var relId = String(notifValues[n][6] || '');
    var title = String(notifValues[n][2] || '');
    if (title.indexOf('Overdue follow-up:') === 0 && relId) {
      existingKeys[relId] = true;
    }
  }

  var nowIso = new Date().toISOString();
  var created = 0;

  for (var i = 1; i < fuValues.length; i++) {
    var row = fuValues[i];
    var status = String(row[col['status']] || '');
    var dueDate = String(row[col['due_date']] || '').slice(0, 10);
    var appId = String(row[col['application_id']] || '');
    var userId = String(row[col['user_id']] || '');
    var company = String(row[col['company_name']] || 'Unknown Company');
    var role = String(row[col['job_role']] || 'Role');

    if (status === 'Completed' || !dueDate || dueDate > todayIso) continue;
    if (appId && existingKeys[appId]) continue;

    notifSheet.appendRow([
      Utilities.getUuid(),
      userId,
      'Overdue follow-up: ' + company,
      'Follow-up for ' + role + ' at ' + company + ' was due on ' + dueDate + '.',
      'follow-up',
      'FALSE',
      appId,
      nowIso
    ]);
    created++;
  }

  Logger.log('HRVerse follow-up check complete. Alerts added: ' + created);
}
