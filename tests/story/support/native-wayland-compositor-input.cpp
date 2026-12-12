// Test-only KWin input for an isolated Wayland session.
#include <QCoreApplication>
#include <KWayland/Client/fakeinput.h>
#include <KWayland/Client/registry.h>
#include <linux/input-event-codes.h>
#include <wayland-client.h>

using namespace KWayland::Client;

int main(int argc, char **argv) {
  QCoreApplication application(argc, argv);
  wl_display *display = wl_display_connect(nullptr);
  if (!display) return 2;
  int result = 0;
  {
    Registry registry;
    FakeInput *input = nullptr;
    QObject::connect(&registry, &Registry::fakeInputAnnounced, &registry,
                     [&](quint32 name, quint32 version) {
                       input = registry.createFakeInput(name, version, &registry);
                     });
    registry.create(display);
    registry.setup();
    if (wl_display_roundtrip(display) < 0 || !input || !input->isValid()) {
      result = 3;
    } else {
      input->authenticate(QStringLiteral("IDE isolated GUI test"),
                          QStringLiteral("Qualify editor clipboard input"));
      auto key = [&](unsigned int code) {
        input->requestKeyboardKeyPress(code);
        input->requestKeyboardKeyRelease(code);
      };
      input->requestKeyboardKeyPress(KEY_LEFTCTRL);
      key(KEY_A);
      input->requestKeyboardKeyRelease(KEY_LEFTCTRL);
      wl_display_roundtrip(display);
      input->requestKeyboardKeyPress(KEY_LEFTCTRL);
      key(KEY_C);
      input->requestKeyboardKeyRelease(KEY_LEFTCTRL);
      if (wl_display_roundtrip(display) < 0) result = 4;
    }
  }
  wl_display_disconnect(display);
  return result;
}
