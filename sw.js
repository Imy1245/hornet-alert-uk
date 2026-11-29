// Hornet Alert UK service worker.
//
// Only job: show a push notification when the monitor finds a new
// hornet record, and open the app when the notification is tapped.
// No caching: the app always fetches live data, so nothing is
// stored here.

var APP_URL = "https://hornet-alert-uk.vercel.app/";

self.addEventListener("push", function (event) {
  var data = {};
  try {
    if (event.data) data = event.data.json();
  } catch (e) {
    data = {};
  }

  var title = data.title || "Hornet Alert UK";
  var body =
    data.body ||
    "A new Asian hornet record has appeared near Sherborne.";
  var url = data.url || APP_URL;

  event.waitUntil(
    self.registration.showNotification(title, {
      body: body,
      tag: data.tag || "hornet-alert-new-record",
      icon: "/icon-192.png",
      badge: "/icon-192.png",
      data: { url: url }
    })
  );
});

self.addEventListener("notificationclick", function (event) {
  event.notification.close();
  var url =
    (event.notification.data && event.notification.data.url) ||
    APP_URL;

  event.waitUntil(
    self.clients
      .matchAll({ type: "window", includeUncontrolled: true })
      .then(function (clients) {
        for (var i = 0; i < clients.length; i++) {
          var client = clients[i];
          if (
            new URL(client.url).origin === self.location.origin
          ) {
            return client.focus();
          }
        }
        return self.clients.openWindow(url);
      })
  );
});
