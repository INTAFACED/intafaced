{ cd /opt/intafaced; . ./.env
ask() { curl -s -w ' %{http_code}\n' "https://$SITE/api/identity/trpc/auth.$1" -H "origin: https://$SITE" -H @/root/pass -H 'content-type: application/json' -d "$2"; }
ask requestEmailConfirmation '{}'; read -p "The 6 digits from the mail: " C; ask confirmEmailCode "{\"code\":\"$C\"}"
}
