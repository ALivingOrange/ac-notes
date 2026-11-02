// The email relay: a Google Apps Script web app that sends the server's emails
// from the Gmail account it belongs to. The server can't send email itself,
// because Render's free plan blocks the ports email servers use; this script
// is reached over HTTPS instead. Setup steps: docs/deployment.md.
//
// The server POSTs { secret, to, subject, text }. The secret must match the
// script property SECRET (and the server's EMAIL_RELAY_SECRET), so nobody
// else can send mail from the account through this URL. The answer is
// { ok: true }, or { ok: false, error } (Apps Script always answers 200).

function doPost(event) {
  try {
    var request = JSON.parse(event.postData.contents);
    var secret = PropertiesService.getScriptProperties().getProperty('SECRET');
    if (!secret || request.secret !== secret) return answer({ ok: false, error: 'wrong secret' });
    if (MailApp.getRemainingDailyQuota() < 1) return answer({ ok: false, error: 'daily quota used up' });
    MailApp.sendEmail(request.to, request.subject, request.text, { name: 'AC Notes' });
    return answer({ ok: true });
  } catch (error) {
    return answer({ ok: false, error: String(error) });
  }
}

function answer(body) {
  return ContentService.createTextOutput(JSON.stringify(body)).setMimeType(ContentService.MimeType.JSON);
}
