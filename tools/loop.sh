for k in "$@"; do ELIS_EARLY=1 python3 auto_models.py $k 2>/dev/null | grep -E "^experiment|^EARLY|^20|better" >> loop.log; done
