(() => {
  'use strict';
  const byId = id => document.getElementById(id);
  const admin = byId('laboAdministration');
  const filters = byId('laboCatalogFilters');
  const more = byId('laboCatalogMore');
  const catalogStatus = byId('laboCatalogStatus');
  const facetNames = ['category', 'price', 'license', 'commercial'];
  if (filters.elements.namedItem('install')) facetNames.push('install');
  let catalogue;
  let shown = 24;

  function element(tag, value) {
    const node = document.createElement(tag);
    if (value) node.textContent = value;
    return node;
  }

  function link(label, target) {
    try {
      const url = new URL(target);
      if (url.protocol === 'https:' && !url.username && !url.password) {
        const anchor = element('a', label);
        anchor.href = url.href;
        anchor.target = '_blank';
        anchor.rel = 'noopener noreferrer';
        return anchor;
      }
    } catch (error) {
      // Certains registres ne déclarent aucun site.
    }
    return element('span', label);
  }

  function card(name, publisher) {
    const item = element('section');
    const header = element('h3');
    const mark = element('span', String(publisher || name || '').split(/[ ._-]+/).slice(0, 2)
      .map(word => word[0]).join('').toUpperCase());
    mark.className = 'labo-mark';
    mark.setAttribute('aria-hidden', 'true');
    header.append(mark, document.createTextNode(name));
    item.append(header);
    return item;
  }

  function detail(item, label, value, fallback = 'À vérifier') {
    item.append(element('p', `${label} · ${value || fallback}`));
  }

  function options(name, values) {
    const select = filters.elements.namedItem(name);
    const previous = select.value;
    select.replaceChildren(select.options[0]);
    [...new Set(values.filter(Boolean))].sort((a, b) => a.localeCompare(b, 'fr')).forEach(value => {
      const option = element('option', value);
      option.value = value;
      select.append(option);
    });
    select.value = [...select.options].some(option => option.value === previous) ? previous : '';
  }

  function matches(entry) {
    const filter = new FormData(filters);
    if (filter.get('platform') && !entry.platforms.includes(filter.get('platform'))) return false;
    if (facetNames.some(key => filter.get(key) && filter.get(key) !== entry[key])) return false;
    const search = filter.get('query').trim().toLocaleLowerCase('fr');
    return [entry.name, entry.description, entry.publisher, entry.id].join(' ').toLocaleLowerCase('fr').includes(search);
  }

  function renderEntries() {
    if (!catalogue) return;
    const entries = catalogue.entries.filter(matches);
    const cards = entries.slice(0, shown).map(entry => {
      const item = card(entry.name, entry.publisher);
      detail(item, 'Éditeur', entry.publisher);
      item.append(element('p', entry.description));
      detail(item, 'Catégorie', entry.category);
      detail(item, 'IA documentées', entry.platforms.join(', '), 'Compatibilité inconnue');
      detail(item, 'Abonnement', entry.subscription);
      detail(item, 'Prix et licence', `${entry.price} · ${entry.license}`);
      detail(item, 'Usage commercial', entry.commercial);
      if (catalogue.scope !== 'public') {
        detail(item, 'Installation, activation et état', `${entry.install} · ${entry.activation} · ${entry.health}`);
      }
      detail(item, 'Données', entry.data);
      detail(item, 'Autorisations', entry.permissions);
      detail(item, 'Limites', entry.limitations);
      detail(item, entry.source === 'mcp-registry' ? 'Mise à jour déclarée' : 'Source vérifiée', entry.checkedAt);
      if (entry.url) {
        item.append(link(entry.source === 'mcp-registry' ? 'Site déclaré dans le registre' : 'Site officiel', entry.url));
      }
      return item;
    });
    byId('laboCatalogEntries').replaceChildren(...cards);
    more.hidden = entries.length <= shown;
    const registry = catalogue.registry;
    const coverage = registry.status === 'SOURCE_COMPLETE' ? 'Pagination du registre parcourue' :
      registry.status === 'LIMIT_REACHED' ? 'Limite de pagination du registre atteinte' : 'Registre à actualiser';
    catalogStatus.textContent = `Catalogue partiel · ${entries.length} résultat(s) sur ${catalogue.entries.length}`;
    if (catalogue.scope !== 'public') catalogStatus.textContent += ` · ${coverage}`;
    if (registry.checkedAt) catalogStatus.textContent += ` · ${new Date(registry.checkedAt).toLocaleString('fr-FR')}`;
  }

  async function get(path) {
    const response = await fetch(path, {cache: 'no-store', mode: 'same-origin'});
    if (!response.ok || !response.headers.get('content-type')?.startsWith('application/json')) throw new Error();
    return response.json();
  }

  async function loadCatalogue() {
    try {
      const data = await get('labo-catalogue.json');
      if (data.schema !== 'studioxel-connecteurs/1') throw new Error();
      const providers = data.providers.map(provider => {
        const item = card(provider.name, provider.publisher);
        item.append(element('p', provider.features));
        detail(item, 'Exemples dans la documentation publique', Array.isArray(provider.models) ? provider.models.join(', ') : '');
        if (data.scope !== 'public') {
          detail(item, 'Compte et abonnement StudioXel', provider.account);
          detail(item, 'Quotas', provider.quota);
          detail(item, 'Renouvellement', provider.renewal);
          detail(item, 'Dépenses', provider.spending);
          detail(item, 'Agents', provider.agents);
        }
        item.append(link('Modèles et documentation', provider.modelDocs || provider.docs), element('br'),
          link('Catalogue ou console du fournisseur', provider.catalog));
        return item;
      });
      const sources = data.sources.map(source => {
        const item = element('li');
        item.append(link(source.name, source.url), document.createTextNode(` · ${source.mode} · ${source.coverage}`));
        return item;
      });
      byId('laboProviders').replaceChildren(...providers);
      byId('laboCatalogSources').replaceChildren(...sources);
      options('platform', data.providers.map(provider => provider.name));
      facetNames.forEach(key => options(key, data.entries.map(entry => entry[key])));
      catalogue = data;
      renderEntries();
    } catch (error) {
      catalogStatus.textContent = catalogue ? 'Actualisation impossible. Dernier catalogue conservé.' : 'Catalogue indisponible.';
    }
  }

  filters.addEventListener('submit', event => event.preventDefault());
  filters.addEventListener('input', () => { shown = 24; renderEntries(); });
  more.addEventListener('click', () => { shown += 24; renderEntries(); });
  byId('laboAdminRefresh').addEventListener('click', loadCatalogue);
  admin.addEventListener('toggle', () => {
    if (admin.open) loadCatalogue();
  });
})();
