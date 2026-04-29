# VSX Tracking Proxy

Proxy serverless sécurisé entre Shopify et l'API Geodis pour la page de suivi de commande VSX.

## 🏗️ Architecture

```
Page Shopify (vsx.fr)
       ↓
/apps/tracking (App Proxy Shopify)
       ↓
ce backend Vercel (vsx-tracking-proxy.vercel.app/api/tracking)
       ↓
   ┌───┴───────────────────┐
   ↓                       ↓
Shopify Admin API      API Geodis Zoom
(commande + adresse)   (statut palette)
```

## 🚀 Déploiement

### 1. Pousser ce dossier sur GitHub

```bash
git init
git add .
git commit -m "Initial commit"
git branch -M main
git remote add origin https://github.com/TON-USER/vsx-tracking-proxy.git
git push -u origin main
```

### 2. Importer le repo sur Vercel

1. Va sur https://vercel.com/new
2. Importe le repo GitHub
3. Framework preset : **Other**
4. Build command : (laisse vide)
5. Output directory : (laisse vide)
6. Clique **Deploy**

### 3. Configurer les variables d'environnement

Dans le projet Vercel → **Settings** → **Environment Variables**, ajoute :

| Nom | Valeur | Environnement |
|-----|--------|---------------|
| `SHOPIFY_SHOP_DOMAIN` | `vsx.myshopify.com` | All |
| `SHOPIFY_ADMIN_TOKEN` | `shpat_...` | All |
| `SHOPIFY_APP_PROXY_SECRET` | `...` (API secret key) | All |
| `GEODIS_API_KEY` | ta nouvelle clé | All |
| `GEODIS_API_ID` | `3336664` | All |

⚠️ **Après avoir ajouté les variables, redéploie** (onglet Deployments → ⋯ → Redeploy)

### 4. Créer l'app custom Shopify

1. **Admin Shopify** → **Settings** → **Apps and sales channels** → **Develop apps**
2. **Create an app** → nomme-la "VSX Tracking"
3. **Configuration** → **Admin API integration** :
   - Coche `read_orders` (et `read_assigned_fulfillment_orders` si dispo)
4. **Configuration** → **App proxy** :
   - **Subpath prefix** : `apps`
   - **Subpath** : `tracking`
   - **Proxy URL** : `https://TON-PROJET.vercel.app/api/tracking`
5. **Save**, puis **Install app**
6. Dans **API credentials** :
   - Copie l'**Admin API access token** (commence par `shpat_`) → variable `SHOPIFY_ADMIN_TOKEN`
   - Copie l'**API secret key** → variable `SHOPIFY_APP_PROXY_SECRET`

### 5. Tester

Une fois l'app installée et les variables configurées, teste depuis ta page Shopify de suivi.

L'URL `https://ta-boutique.com/apps/tracking?order_name=1234&postal_code=13000` doit
renvoyer du JSON (Shopify ajoute automatiquement la signature HMAC).

## 🔒 Sécurité

- ✅ La clé Geodis n'est jamais exposée côté client
- ✅ Toutes les requêtes sont vérifiées par signature HMAC Shopify
- ✅ Le code postal de livraison est exigé pour empêcher la consultation de commandes par devinette du numéro
- ✅ Les variables sensibles sont stockées uniquement dans Vercel

## 📁 Structure

```
vsx-tracking-proxy/
├── api/
│   └── tracking.js       ← endpoint serverless principal
├── .env.example          ← modèle de variables d'environnement
├── .gitignore
├── package.json
├── vercel.json           ← config Vercel
└── README.md
```

## 🛠️ Maintenance

- Si tu changes de transporteur, ajoute simplement la détection dans `detectCarrier()` (api/tracking.js)
- Pour ajouter un nouveau type d'info Geodis, modifie le rendu côté Shopify (section `vsx-tracking.liquid`)
- Les logs Vercel sont consultables dans **Deployments** → ton déploiement → **Functions**
