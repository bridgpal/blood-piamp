# Run PiAmp on 64-bit Raspberry Pi OS

Use a development machine with the [build prerequisites](../README.md#quick-start). The Pi needs a 64-bit Linux installation and Docker. The archive includes the server and browser assets. Music stays on the Pi.

## Build on the development machine

From the repository root, run the following commands.

```sh
python3 scripts/prepare-blood-cross.py
BLOOD_CC="$PWD/target/toolchains/clang-musl" \
BLOOD_MUSL_SYSROOT="$PWD/target/toolchains/musl-arm64" \
scripts/build-blood-arm64.sh
```

The helper downloads checksum-pinned Alpine packages and extracts musl headers and ARM64 link objects under `target/toolchains`. The build creates `target/blood/piamp-arm64-image.tar`. Docker is only required on the machine running the container.

Copy the archive to the Pi. Replace `my-pi` with your SSH host.

```sh
scp target/blood/piamp-arm64-image.tar my-pi:~/
```

## Start on the Pi

Set `MUSIC` to an absolute path that contains your `Albums` and `Singles` folders. The current user must be able to read those files. The example assumes your account has Docker access.

```sh
MUSIC="$HOME/Music"
docker load --input "$HOME/piamp-arm64-image.tar"
docker run --detach --name blood-piamp \
  --read-only --cap-drop ALL --security-opt no-new-privileges=true \
  --user "$(id -u):$(id -g)" \
  --mount "type=bind,source=$MUSIC,target=/music,readonly" \
  --env PIAMP_MUSIC_DIR=/music \
  --publish 127.0.0.1:3030:3030 \
  blood-piamp:local
curl -fsS http://127.0.0.1:3030/api/health
```

The published port only listens on the Pi's loopback address. To listen from another computer, run the following command on that computer and keep the SSH session open.

```sh
ssh -N -L 127.0.0.1:3030:127.0.0.1:3030 my-pi
```

Open [127.0.0.1:3030](http://127.0.0.1:3030) in your browser. PiAmp has no login screen. Avoid exposing the HTTP port directly to the internet.

Use `docker stop blood-piamp` and `docker start blood-piamp` to stop and restart the container. To install a new build, load the new archive, stop and remove the old container, then repeat the run command. The music directory is a separate read-only mount.
