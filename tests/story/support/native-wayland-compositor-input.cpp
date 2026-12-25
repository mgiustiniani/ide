// Test-only KWin input for an isolated Wayland session.
#include <QCoreApplication>
#include <KWayland/Client/fakeinput.h>
#include <KWayland/Client/registry.h>
#include <linux/input-event-codes.h>
#include <wayland-client.h>

using namespace KWayland::Client;

int main(int argc, char **argv) {
  QCoreApplication application(argc, argv);
  const QString mode = application.arguments().value(1, QStringLiteral("copy"));
  if (argc > 2 || (mode != "copy" && mode != "folder-location" && mode != "folder-confirm")) {
    return 1;
  }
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
                          QStringLiteral("Qualify input on the owned test surface"));
      auto key = [&](unsigned int code) {
        input->requestKeyboardKeyPress(code);
        input->requestKeyboardKeyRelease(code);
      };
      auto control = [&](unsigned int code) {
        input->requestKeyboardKeyPress(KEY_LEFTCTRL);
        key(code);
        input->requestKeyboardKeyRelease(KEY_LEFTCTRL);
      };
      if (mode == "folder-location") {
        control(KEY_L);
      } else if (mode == "folder-confirm") {
        key(KEY_ENTER);
      } else {
        control(KEY_A);
        wl_display_roundtrip(display);
        control(KEY_C);
      }
      if (wl_display_roundtrip(display) < 0) result = 4;
    }
  }
  wl_display_disconnect(display);
  return result;
}
