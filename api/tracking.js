import crypto from 'crypto';

// ============================================================
// VARIABLES D'ENVIRONNEMENT À DÉFINIR DANS VERCEL :
//
// SHOPIFY_SHOP_DOMAIN      -> ex: vsx-france.myshopify.com (sans https://)
// SHOPIFY_ADMIN_TOKEN      -> Admin API access token (custom app, scope read_orders)
// SHOPIFY_APP_PROXY_SECRET -> Le "API secret key" de ton app custom Shopify
// GEODIS_API_KEY           -> ta NOUVELLE clé Geodis (régénérée !)
// GEODIS_API_ID            -> ton identifiant Geodis (ex: 3336664)
//
// ============================================================

const GEODIS_ENDPOINT = 'https://espace-client.geodis.com/services/api/zoomclient/recherchercolis';

/**
 * Vérifie la signature HMAC envoyée par Shopify App Proxy.
 * Cette étape est critique : elle garantit que la requête vient bien
 * de Shopify et non d'un tiers qui essaierait d'appeler ton API.
 */
function verifyShopifyProxy(query, secret) {
  if (!secret) {
    console.error('SHOPIFY_APP_PROXY_SECRET non défini');
    return false;
  }

  const { signature, ...rest } = query;
  if (!signature) return false;

  // Shopify trie les paramètres par ordre alphabétique et les concatène sans séparateur
  const sortedParams = Object.keys(rest)
    .sort()
    .map(key => {
      const value = Array.isArray(rest[key]) ? rest[key].join(',') : rest[key];
      return `${key}=${value}`;
    })
    .join('');

  const calculated = crypto
    .createHmac('sha256', secret)
    .update(sortedParams)
    .digest('hex');

  try {
    return crypto.timingSafeEqual(
      Buffer.from(calculated, 'hex'),
      Buffer.from(signature, 'hex')
    );
  } catch (e) {
    return false;
  }
}

/**
 * Récupère la commande Shopify via l'Admin API GraphQL et vérifie
 * que le code postal de livraison correspond à celui saisi par le client.
 */
async function getShopifyOrder(orderName, postalCode) {
  const cleanOrderName = orderName.replace(/^#/, '').trim();

  const query = `
    query getOrder($query: String!) {
      orders(first: 1, query: $query) {
        edges {
          node {
            id
            name
            createdAt
            displayFinancialStatus
            displayFulfillmentStatus
            shippingAddress {
              zip
              city
              country
            }
            fulfillments {
              status
              createdAt
              trackingInfo {
                company
                number
                url
              }
            }
            tags
          }
        }
      }
    }
  `;

  const response = await fetch(
    `https://${process.env.SHOPIFY_SHOP_DOMAIN}/admin/api/2024-10/graphql.json`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Shopify-Access-Token': process.env.SHOPIFY_ADMIN_TOKEN,
      },
      body: JSON.stringify({
        query,
        variables: { query: `name:${cleanOrderName}` },
      }),
    }
  );

  if (!response.ok) {
    console.error('Erreur Shopify Admin API:', response.status);
    return null;
  }

  const data = await response.json();
  const order = data?.data?.orders?.edges?.[0]?.node;
  if (!order) return null;

  // Vérification du code postal (sécurité : empêche un tiers de consulter
  // une commande avec juste un numéro de commande deviné)
  const orderZip = (order.shippingAddress?.zip || '').replace(/\s+/g, '').toLowerCase();
  const inputZip = postalCode.replace(/\s+/g, '').toLowerCase();
  if (orderZip !== inputZip) return null;

  return order;
}

/**
 * Détecte le transporteur utilisé pour cette commande.
 * Priorité :
 *   1. tracking_company saisi dans Shopify lors de l'expédition
 *   2. tags de la commande
 *   3. fallback "pending" si pas encore expédié
 */
function detectCarrier(order) {
  const trackingInfo = order.fulfillments?.[0]?.trackingInfo?.[0];
  const company = (trackingInfo?.company || '').toLowerCase();
  const tags = (order.tags || []).map(t => t.toLowerCase());

  if (company.includes('geodis') || tags.includes('geodis')) return 'geodis';
  if (company.includes('dpd') || tags.includes('dpd')) return 'dpd';
  if (company.includes('ceva') || tags.includes('ceva')) return 'ceva';

  return 'pending';
}

/**
 * Appelle l'API Geodis Zoom pour récupérer le statut détaillé d'un colis.
 * En cas d'erreur, on renvoie un objet d'erreur (la page affichera les
 * informations basiques sans les détails Geodis).
 */
async function fetchGeodisTracking(trackingNumber) {
  if (!process.env.GEODIS_API_KEY || !process.env.GEODIS_API_ID) {
    return { error: 'geodis_not_configured' };
  }

  try {
    const body = {
      refUniExp: trackingNumber,
      cabExp: trackingNumber,
      noRecepisse: trackingNumber,
    };

    const response = await fetch(GEODIS_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-API-Key': process.env.GEODIS_API_KEY,
        'X-API-Id': process.env.GEODIS_API_ID,
      },
      body: JSON.stringify(body),
    });

    if (!response.ok) {
      console.error('Erreur API Geodis:', response.status);
      return { error: 'geodis_api_error', status: response.status };
    }

    const data = await response.json();
    return { data };
  } catch (err) {
    console.error('Exception API Geodis:', err.message);
    return { error: 'geodis_fetch_failed' };
  }
}

/**
 * Handler principal de l'endpoint /apps/tracking
 */
export default async function handler(req, res) {
  // CORS et type de réponse
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');

  // Sécurité : seules les requêtes signées par Shopify App Proxy sont acceptées
  const isValid = verifyShopifyProxy(req.query, process.env.SHOPIFY_APP_PROXY_SECRET);
  if (!isValid) {
    return res.status(401).json({ error: 'invalid_signature' });
  }

  const { order_name, postal_code } = req.query;
  if (!order_name || !postal_code) {
    return res.status(400).json({ error: 'missing_params' });
  }

  // 1. Récupération + vérification de la commande
  let order;
  try {
    order = await getShopifyOrder(order_name, postal_code);
  } catch (err) {
    console.error('Erreur récupération commande:', err.message);
    return res.status(500).json({ error: 'shopify_error' });
  }

  if (!order) {
    return res.status(404).json({
      error: 'not_found',
      message: 'Aucune commande ne correspond à ces informations.',
    });
  }

  // 2. Détection du transporteur
  const carrier = detectCarrier(order);
  const fulfillment = order.fulfillments?.[0];
  const trackingInfo = fulfillment?.trackingInfo?.[0];

  const baseResponse = {
    order: {
      name: order.name,
      created_at: order.createdAt,
      financial_status: order.displayFinancialStatus,
      fulfillment_status: order.displayFulfillmentStatus,
      city: order.shippingAddress?.city,
    },
    carrier,
    tracking_number: trackingInfo?.number || null,
    tracking_url: trackingInfo?.url || null,
    shipped_at: fulfillment?.createdAt || null,
  };

  // 3. Si Geodis, on enrichit avec les données live de l'API Geodis
  if (carrier === 'geodis' && trackingInfo?.number) {
    const geodisResult = await fetchGeodisTracking(trackingInfo.number);
    if (geodisResult.data) {
      baseResponse.geodis = geodisResult.data;
    } else if (geodisResult.error) {
      baseResponse.geodis_error = geodisResult.error;
    }
  }

  return res.status(200).json(baseResponse);
}
