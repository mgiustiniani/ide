#!/bin/sh
IFS= read -r request || :
case "$request" in
  *'"port":27101}'*) printf '["alpha"]' ;;
  *'"port":27102}'*) printf '["same","same"]' ;;
  *'"port":27103}'*)
    i=0
    while [ "$i" -lt 20000 ]; do printf 'xxxxxxxx'; i=$((i + 1)); done
    ;;
  *'"port":27104}'*) exec /bin/sleep 30 ;;
  *) exit 1 ;;
esac
