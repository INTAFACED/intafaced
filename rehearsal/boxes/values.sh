cat > /root/values <<'END'
COMMIT=the 40 characters from above
NINO=0x, the address Nino signs with
PHANTOM=0x, the address Phantom signs with
ACCOUNT=0x, the address of the trading wallet
END
. /root/values; echo "$COMMIT"; echo "$NINO"; echo "$PHANTOM"; echo "$ACCOUNT"
