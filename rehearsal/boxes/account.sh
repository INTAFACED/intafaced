cd /opt/intafaced; . ./.env
read -p "Invitation: " I; read -p "Name in the app: " H; read -p "E-mail: " E; read -s -p "New password: " P; echo
I="$I" H="$H" E="$E" P="$P" node -e 'const {I,H,E,P}=process.env;console.log(JSON.stringify({invite:I.trim(),handle:H.trim(),email:E.trim(),password:P}))' | curl -s -o /root/answer -w '%{http_code}\n' "https://$SITE/api/identity/trpc/auth.registerFounder" -H "origin: https://$SITE" -H 'content-type: application/json' --data-binary @-
unset P; grep -o '"message":"[^"]*"' /root/answer | head -1; rm -f /root/answer
