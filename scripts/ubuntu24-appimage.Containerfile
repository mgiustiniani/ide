# Build and GUI qualification dependencies for the Linux x86-64 AppImage.
FROM docker.io/library/ubuntu:24.04@sha256:2cdbdced2e493da98397988c0b9d4da21e8d4e4294a9bda51ee17d2df95e246a

RUN apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
    bubblewrap build-essential ca-certificates curl dbus-x11 desktop-file-utils file fonts-dejavu-core \
    gir1.2-gtk-3.0 git libayatana-appindicator3-dev librsvg2-dev libssl-dev libwebkit2gtk-4.1-dev \
    libxdo-dev patchelf pkg-config python3 python3-gi squashfs-tools unzip webkit2gtk-driver wget xauth xvfb
