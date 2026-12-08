(() => {
  'use strict';
  const byId = id => document.getElementById(id);
  const admin = byId('laboAdministration');
  const filters = byId('laboCatalogFilters');
  const more = byId('laboCatalogMore');
  const catalogStatus = byId('laboCatalogStatus');
  const reset = byId('laboCatalogReset');
  const refresh = byId('laboAdminRefresh');
  const freshness = byId('laboCatalogFreshness');
  const loadStatus = byId('laboCatalogLoad');
  const verifiedStatus = byId('laboCatalogVerified');
  const registryStatus = byId('laboCatalogRegistry');
  const privateCatalogue = !!byId('laboCataloguePrive');
  const facetNames = ['category', 'price', 'license', 'commercial'];
  for (const name of ['install','health','department','purpose']) if (filters.elements.namedItem(name)) facetNames.push(name);
  // Ouvrir le panneau avant le saut natif vers une ancre de la navigation.
  const navigationTargets = new Set(['laboAiHeading', 'laboCatalogHeading', 'laboCentre', 'laboProjets', 'laboAutomatisation', 'laboCommandsHeading', 'laboJournal']);
  if (privateCatalogue) navigationTargets.add('laboResearchHeading');
  function reveal(target) {
    if (!navigationTargets.has(target)) return;
    let panel = byId(target);
    while ((panel = panel?.closest('details'))) {
      panel.open = true;
      panel = panel.parentElement;
    }
  }
  document.querySelectorAll('.labo-nav a[href^="#"], a[data-labo-jump]').forEach(link => {
    link.addEventListener('click', () => reveal(link.hash.slice(1)));
  });
  const initialTarget = location.hash.slice(1);
  if (navigationTargets.has(initialTarget)) {
    reveal(initialTarget);
    byId(initialTarget)?.scrollIntoView();
  }
  let catalogue;
  let activityIndex = [];
  let projectIndex = [];
  let refreshAgentPanel = () => {};
  if (privateCatalogue) {
    document.addEventListener('labo:verified-activity', event => {
      activityIndex = event.detail;
      byId('laboCampusLive').textContent = activityIndex.length
        ? activityIndex.length + ' agent(s) selon le dernier relevé.'
        : 'Aucune activité confirmée dans cette vue.';
      refreshAgentPanel();
    });
    document.addEventListener('labo:project-index', event => {
      projectIndex = event.detail.items;
      const readout = byId('laboCampusResult').querySelector('p');
      readout.textContent = event.detail.summary;
    });
  }
  const PAGE_SIZE = 24;
  let shown = PAGE_SIZE;
  let loading = false;
  let loadedAt;
  let snapshotKey;
  let requestedAt = 0;
  const DAY = 24 * 60 * 60 * 1000;
  const formatDay = new Intl.DateTimeFormat('fr-FR', {dateStyle:'long', timeZone:'UTC'});
  const formatMoment = new Intl.DateTimeFormat('fr-FR', {dateStyle:'short', timeStyle:'short'});
  const officialDay = value => {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return 'Non renseignée';
    const date = new Date(value + 'T00:00:00Z');
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
      ? formatDay.format(date) : 'Non renseignée';
  };
  function renderFreshness(state) {
    freshness.dataset.load = state;
    refresh.setAttribute('aria-disabled', String(state === 'loading'));
    if (state === 'loading') {
      loadStatus.textContent = catalogue ? 'Actualisation en cours ; les fiches restent accessibles.' : 'Chargement en cours…';
    } else if (state === 'ready') {
      loadStatus.textContent = 'Dernière lecture réussie : ' + formatMoment.format(loadedAt) + '.';
    } else if (state === 'retained') {
      loadStatus.textContent = 'Actualisation impossible ; dernière lecture réussie : ' + formatMoment.format(loadedAt) + '.';
    } else {
      loadStatus.textContent = 'Catalogue indisponible. Réessaie avec Actualiser.';
    }
  }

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
    const mark = element('span', String(publisher || name || '').split(/[ ._-]+/).filter(Boolean).slice(0, 2)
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
      const title = name === 'department' ? catalogue?.research?.departments?.find(row => row.id === value)?.title : undefined;
      const option = element('option', title || value);
      option.value = value;
      select.append(option);
    });
    select.value = [...select.options].some(option => option.value === previous) ? previous : '';
  }

  const normalize = value => String(value ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('fr');
  const labels = [['query', 'Recherche'], ['platform', 'IA'], ['category', 'Catégorie'], ['price', 'Prix'],
    ['license', 'Licence'], ['commercial', 'Usage commercial'], ['install', 'Installation'], ['health','État attesté'], ['department','Département'], ['purpose','Fonctionnalité']];
  function matches(entry, filter) {
    if (filter.get('platform') && !entry.platforms.includes(filter.get('platform'))) return false;
    if (facetNames.some(key => filter.get(key) && filter.get(key) !== entry[key])) return false;
    const search = normalize(filter.get('query')).trim();
    return normalize([entry.name, entry.description, entry.publisher, entry.id, entry.purpose].join(' ')).includes(search);
  }

  function detailsBox(item, title) {
    const box = element('details');
    box.className = 'labo-details';
    box.append(element('summary', title));
    item.append(box);
    return box;
  }

  function renderEntries() {
    if (!catalogue) return;
    const filter = new FormData(filters);
    const entries = catalogue.entries.filter(entry => matches(entry, filter));
    const cards = entries.slice(0, shown).map(entry => {
      const item = card(entry.name, entry.publisher);
      const chips = element('p');
      chips.className = 'labo-chip-row';
      for (const value of [entry.category, entry.price, entry.license].filter(Boolean)) {
        const chip = element('span', value);
        chip.className = 'labo-chip';
        chips.append(chip);
      }
      item.append(chips, element('p', entry.description));
      detail(item, 'IA documentées', entry.platforms.join(', '), 'Compatibilité inconnue');
      const box = detailsBox(item, 'Données, droits et conditions');
      detail(box, 'Éditeur', entry.publisher);
      detail(box, 'Abonnement', entry.subscription);
      detail(box, 'Usage commercial', entry.commercial);
      if (privateCatalogue && catalogue.scope !== 'public') {
        detail(box, 'État local (distinct de la vérification officielle)', [entry.install, entry.activation, entry.health].filter(Boolean).join(' · '), 'Non observé');
      }
      detail(box, 'Données', entry.data);
      detail(box, 'Autorisations', entry.permissions);
      detail(box, 'Limites', entry.limitations);
      detail(box, entry.source === 'mcp-registry' ? 'Mise à jour déclarée' : 'Source vérifiée', entry.checkedAt);
      if (entry.source !== 'mcp-registry' && entry.url) box.append(link('Site officiel', entry.url));
      return item;
    });
    byId('laboCatalogEntries').replaceChildren(...cards);
    if (!cards.length) byId('laboCatalogEntries').append(element('p','Aucun résultat pour ces filtres.'));
    more.hidden = entries.length <= shown;
    const applied = labels.filter(([key]) => filter.get(key)?.trim()).map(([key, title]) =>
      `${title} : ${filter.get(key).trim()}`);
    reset.disabled = !applied.length;
    catalogStatus.textContent = `Catalogue partiel · ${entries.length} résultat(s) sur ${catalogue.entries.length}`;
    if (applied.length) catalogStatus.textContent += ` · ${applied.join(' ; ')}`;

  }

  function filterForProvider(name) {
    // Réinitialiser les autres facettes pour ne pas masquer les résultats de cette IA.
    filters.reset();
    filters.elements.namedItem('platform').value = name;
    shown = PAGE_SIZE;
    renderEntries();
    const heading = byId('laboCatalogHeading');
    heading.scrollIntoView();
    heading.focus({preventScroll:true});
  }

  async function get(path) {
    const response = await fetch(path, {cache: 'no-store', mode: 'same-origin'});
    if (!response.ok || !response.headers.get('content-type')?.startsWith('application/json')) throw new Error();
    return response.json();
  }

  function researchLink(label, target, root) {
    try {
      const url = new URL(target);
      if (root.protocol === 'https:' && url.origin === root.origin && url.pathname.startsWith(root.pathname) &&
          !url.username && !url.password && !url.search) return link(label, url.href);
    } catch (error) {
      // Une référence absente ou non autorisée reste du texte.
    }
    return element('span', label);
  }

  // Repères dessinés pour le Labo : aucun logo tiers ni donnée d’état dans un pictogramme.
  const districts = {
    audio: 'M2 12h3l2-7 3 14 3-10 2 6 2-3h5 M3 3h18 M3 21h18',
    audiovisuel: 'M2 6h20v13H2z M8 9v7l7-3.5z M3 3h4m3 0h4m3 0h4',
    'ia-studioxel': 'M12 2l9 5v10l-9 5-9-5V7z M12 7l4 2v5l-4 3-4-3V9z M12 2v5m9 10-5-3M3 17l5-3',
    artistique: 'M3 17L17 3l4 4L7 21H3z M14 6l4 4 M3 17l4 4 M2 4h7M5.5 1v6',
    ingenierie: 'M8 3h8v4h4v10h-4v4H8v-4H4V7h4z M8 12l3 3 5-6',
    cybersecurite: 'M12 2l8 3v7c0 3-4 7-8 10-4-3-8-7-8-10V5z M8 12l3 3 5-6',
    juridique: 'M12 3v17m-5 0h10M4 6h16M4 6l-3 7h6z M20 6l-3 7h6z',
  };
  const portraits = {
    dot:'M12 2l9 6v8l-9 6-9-6V8z M12 6v4m-2-2h4M7 13h2m6 0h2m-7 4h4',
    chatgpt:'M3 8l5-5h8l5 5v8l-5 5H8l-5-5z M7 11h3m4 0h3m-8 5h6M6 3l2 3m10-3-2 3',
    gemini:'M12 2l8 7v7l-8 6-8-6V9z M9 10l-2 2 2 2m6-4 2 2-2 2M12 3v4m0 11v3',
    deepseek:'M3 8l5-4h10l4 4v8l-4 4H6l-3-4z M7 11h3m4 0h3m-8 4h7M2 6l4 1m13 11 3 3',
    claude:'M4 7l4-4h8l4 4 2 6-4 7H6l-4-7z M7 10v3m10-3v3m-8 4c2 2 4 2 6 0M12 1v3',
    codex:'M4 5h16v14H4z M1 8v8m22-8v8M7 9l2 2-2 2m10-4-2 2 2 2m-6 3h2',
    grok:'M5 4l16 2-4 15H6l-3-9z M7 11l3 1m4 0 3-1m-8 6 6-1M15 5l4-3',
  };
  function glyph(shape) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns,'svg');
    const stroke = document.createElementNS(ns,'path');
    svg.setAttribute('class','atlas-symbol');
    svg.setAttribute('viewBox','0 0 24 24');
    svg.setAttribute('aria-hidden','true');
    svg.setAttribute('focusable','false');
    svg.setAttribute('fill','none');
    svg.setAttribute('stroke','currentColor');
    svg.setAttribute('stroke-width','1.65');
    svg.setAttribute('stroke-linecap','round');
    svg.setAttribute('stroke-linejoin','round');
    stroke.setAttribute('d',shape ?? 'M3 3h18v18H3z M8 12h8m-4-4v8');
    svg.append(stroke);
    return svg;
  }

  function renderResearch(data) {
    const map = privateCatalogue && byId('laboResearchDepartment');
    if (!map || data.scope !== 'private') return;
    const root = new URL(map.closest('[data-research-root]').dataset.researchRoot);
    const status = byId('laboResearchStatus');
    const hub = map.querySelector('.atlas-hub');
    const output = byId('laboResearchDetail');
    const panel = byId('laboCampusPanel');
    const title = byId('laboCampusPanelTitle');
    const form = byId('laboSearch');
    const query = byId('laboSearchQuery');
    const results = byId('laboSearchResults');
    const indicator = byId('laboSearchStatus');
    const list = value => Array.isArray(value) ? value : [];
    const string = value => typeof value === 'string' ? value : '';
    const records = values => list(values).filter(item =>
      typeof item?.id === 'string' && /^[a-z][a-z0-9-]{0,40}$/.test(item.id) && string(item.title || item.name));
    const agents = records(data.research?.agents);
    const departments = records(data.research?.departments);
    const standing = new Map(data.providers.map(provider => [provider.name, provider]));
    let opener;
    function open(label, content, trigger, shape) {
      opener = trigger;
      title.replaceChildren(glyph(shape),document.createTextNode(label));
      output.replaceChildren(...content);
      if (!panel.open) panel.showModal();
      title.focus();
    }
    let openAgent;
    panel.onclose = () => {
      openAgent = undefined;
      if (opener) (opener.isConnected ? opener : query).focus();
      opener = undefined;
    };

    function area(heading, rows, key) {
      const section = element('section');
      section.append(element('h3', heading));
      const items = element('ul');
      for (const row of list(rows)) {
        if (!string(row?.title)) continue;
        const item = element('li');
        item.append(researchLink(row.title, string(row.url), root));
        if (string(row[key])) item.append(document.createTextNode(' · ' + row[key]));
        items.append(item);
      }
      section.append(items.children.length ? items : element('p', 'Aucun élément documenté.'));
      return section;
    }
    function department(dept, trigger) {
      const overview = element('section');
      overview.append(element('h3','Périmètre'),element('p',string(dept.summary)));
      detail(overview,'État',string(dept.state),'Non renseigné');
      detail(overview,'Agents proposés pour la revue',agents.filter(agent => list(dept.suggested).includes(agent.id))
        .map(agent => agent.name).join(', '),'Aucun agent proposé');
      const sections = [overview,area('Travaux',dept.work,'state'),area('Références',dept.references,'kind')];
      const refs = zone => new Set([...list(zone.work),...list(zone.references)].map(row => string(row?.url)).filter(Boolean));
      const here = refs(dept);
      const connections = departments.filter(zone => zone.id !== dept.id)
        .map(zone => ({zone, count:[...refs(zone)].filter(url => here.has(url)).length}))
        .filter(row => row.count).sort((a,b) => b.count - a.count).slice(0,3);
      if (connections.length) {
        const nav = element('section');
        nav.append(element('h3','Passerelles documentaires'),
          element('p','Ces départements partagent des références, pas nécessairement des missions.'));
        for (const {zone,count} of connections) {
          const button = element('button', zone.title + ' · ' + count + ' réf. commune(s)');
          button.type = 'button';
          button.addEventListener('click',() => department(zone,trigger));
          nav.append(button);
        }
        sections.push(nav);
      }
      open(dept.title,sections,trigger,districts[dept.id]);
    }
    function renderAssignment(agent,progress) {
      const active = activityIndex.find(item => normalize(item.agent) === normalize(agent.name));
      progress.replaceChildren();
      if (active) {
        for (const mission of active.missions) {
          progress.append(element('p',[mission.title,mission.phase].filter(Boolean).join(' · ')));
          if (Number.isInteger(mission.percent) && mission.percent >= 0 && mission.percent <= 100) {
            const bar = element('progress');
            bar.max = 100;
            bar.value = mission.percent;
            bar.setAttribute('aria-label','Avancement de ' + mission.title);
            progress.append(bar,element('p',mission.percent + ' % attesté'));
          }
        }
      } else {
        progress.append(element('p','Aucune activité confirmée dans cette vue.'));
      }
      progress.append(element('p','Temps de travail et blocages : non renseignés par ce relevé.'));
    }
    function agentCard(agent, trigger) {
      openAgent = agent;
      const provider = standing.get(agent.name);
      const overview = element('section');
      overview.append(element('h3','Rôle et compétences'),element('p',string(agent.role)));
      const route = provider?.routing;
      detail(overview,'Connexion',string(route?.status),agent.id === 'dot' ? 'Coordination interne, pas de connexion fournisseur' : 'Connexion non vérifiée');
      if (route?.route) detail(overview,'Voie documentée',string(route.route));
      if (route?.next) detail(overview,'Condition avant essai',string(route.next));
      detail(overview,'Quotas',string(provider?.quota),'Non mesurés dans le Labo');
      if (route?.docs) overview.append(link('Documentation de la voie',route.docs));
      const assignment = element('section');
      assignment.append(element('h3','Mission attestée'));
      const progress = element('div');
      renderAssignment(agent,progress);
      assignment.append(progress);
      const tools = element('section');
      tools.append(element('h3','Outils et départements'));
      const roles = element('ul');
      for (const dept of departments.filter(item => list(item.suggested).includes(agent.id))) {
        roles.append(element('li',dept.title));
      }
      if (roles.children.length) tools.append(roles);
      if (provider) {
        const button = element('button','Consulter ses connecteurs');
        button.type = 'button';
        button.onclick = () => {
          opener = null;
          panel.close();
          reveal('laboCatalogHeading');
          filterForProvider(provider.name);
        };
        tools.append(button);
      }
      open(agent.name,[overview,assignment,tools],trigger,portraits[agent.id]);
    }
    function launch(label, art, callback, {mark, district} = {}) {
      const button = element('button');
      button.type = 'button';
      button.setAttribute('aria-label',label);
      button.append(glyph(art));
      if (district) button.dataset.district = district;
      if (mark) {
        const index = element('span',mark);
        index.className = 'atlas-idx';
        index.setAttribute('aria-hidden','true');
        button.append(index);
      }
      button.append(element('span',label));
      button.onclick = () => {
        openAgent = undefined;
        callback(button);
      };
      return button;
    }
    map.replaceChildren(hub,...departments.map((dept,i) =>
      launch(dept.title,districts[dept.id],trigger => department(dept,trigger),
        {district:dept.id,mark:String(i + 1).padStart(2,'0')})));
    byId('laboResearchAgentList').replaceChildren(...agents.map(agent =>
      launch(agent.name,portraits[agent.id],trigger => agentCard(agent,trigger))));
    status.textContent = departments.length ? departments.length + ' départements · références communes' : 'Aucun département disponible.';
    refreshAgentPanel = () => {
      if (panel.open && openAgent && output.lastElementChild) {
        // Actualiser seulement l’activité, sans fermer le panneau ni déplacer le focus.
        const holder = output.children[1]?.querySelector('div');
        if (!holder) return;
        renderAssignment(openAgent,holder);
      }
    };
    const shortcuts = [
      ['Banc audio, enregistrement et WAV','labo-audio'],['Rapport local','labo-rapport'],
      ['Tests et résultats','laboCentre'],['Projets et missions','laboProjets'],
      ['Journal commun','laboJournal'],['Catalogue des connecteurs','laboCatalogHeading'],
    ];
    function jump(id) {
      const target = byId(id);
      if (!target) return;
      reveal(id);
      target.scrollIntoView();
      if (!target.matches('a,button,[tabindex]')) target.tabIndex = -1;
      target.focus({preventScroll:true});
    }
    form.onsubmit = event => {
      event.preventDefault();
      const tokens = normalize(query.value).trim().split(/\s+/).filter(Boolean);
      const index = new Map();
      const add = (kind,label,body,url,action) => {
        const key = kind + '|' + (url || label);
        if (!index.has(key)) index.set(key,{kind,label,body,url,action});
      };
      for (const [label,id] of shortcuts) add('Écran',label,'',undefined,() => jump(id));
      for (const item of projectIndex) add('Ticket',item.label,'projet mission',item.url);
      for (const dept of departments) {
        add('Département',dept.title,dept.summary,undefined,trigger => department(dept,trigger));
        for (const row of [...list(dept.work),...list(dept.references)]) {
          if (string(row?.title)) add(row.kind || 'Travail',row.title,dept.title,row.url);
        }
      }
      for (const agent of agents) add('Agent',agent.name,agent.role,undefined,trigger => agentCard(agent,trigger));
      for (const tool of data.entries) add('Outil',tool.name,[tool.description,tool.category].join(' '),undefined,() => {
        reveal('laboCatalogHeading');
        filters.reset();
        filters.elements.namedItem('query').value = tool.name;
        shown = PAGE_SIZE;
        renderEntries();
        jump('laboCatalogHeading');
      });
      const matched = tokens.length ? [...index.values()].filter(item => {
        const haystack = normalize([item.kind,item.label,item.body].join(' '));
        return tokens.every(token => haystack.includes(token));
      }) : [];
      results.replaceChildren(...matched.slice(0,16).map(item => {
        const row = element('li');
        const label = item.kind + ' · ' + item.label;
        if (item.action) {
          const button = element('button',label);
          button.type = 'button';
          button.onclick = () => {openAgent = undefined; item.action(button);};
          row.append(button);
        } else row.append(researchLink(label,item.url,root));
        return row;
      }));
      results.hidden = !matched.length;
      indicator.textContent = tokens.length ? (matched.length ? matched.length + ' résultat(s)' +
        (matched.length > 16 ? ' · 16 affichés, affine la recherche.' : '.') : 'Aucun résultat dans les sources chargées.')
        : 'Saisis un nom ou un sujet.';
    };
    form.onkeydown = event => {
      if (event.key === 'Escape' && (!results.hidden || query.value)) {
        event.preventDefault();
        results.hidden = true;
        results.replaceChildren();
        query.value = '';
        indicator.textContent = '';
        query.focus();
      }
    };
  }

  async function loadCatalogue() {
    if (loading) return;
    loading = true;
    requestedAt = Date.now();
    renderFreshness('loading');
    try {
      const data = await get('labo-catalogue.json');
      if (data.schema !== 'studioxel-connecteurs/1' || !Array.isArray(data.providers) ||
          !Array.isArray(data.entries) || !Array.isArray(data.sources) || !data.registry ||
          (!privateCatalogue && data.scope !== 'public') ||
          data.entries.some(entry => !entry || typeof entry.name !== 'string' || !Array.isArray(entry.platforms)) ||
          data.providers.some(provider => !provider || typeof provider.name !== 'string') ||
          data.sources.some(source => !source || typeof source.name !== 'string')) throw new Error();
      const nextKey = JSON.stringify(data);
      if (nextKey !== snapshotKey) {
        const providers = data.providers.map(provider => {
          const item = card(provider.name, provider.publisher);
          item.append(element('p', provider.features));
          const box = detailsBox(item, 'Modèles et conditions');
          detail(box, 'Exemples dans la documentation publique', Array.isArray(provider.models) ? provider.models.join(', ') : '');
          if (privateCatalogue && data.scope !== 'public') {
            detail(box, 'Compte et abonnement StudioXel', provider.account);
            detail(box, 'Quotas', provider.quota);
            detail(box, 'Renouvellement', provider.renewal);
            detail(box, 'Dépenses', provider.spending);
            detail(box, 'Agents', provider.agents);
            const routing = provider.routing;
            if (routing && typeof routing === 'object' && !Array.isArray(routing)) {
              const routeBox = detailsBox(item, 'Raccordement StudioXel');
              if (typeof routing.status === 'string') detail(routeBox, 'État du raccordement', routing.status);
              if (typeof routing.route === 'string') detail(routeBox, 'Voie documentée', routing.route);
              if (typeof routing.next === 'string') detail(routeBox, 'Prochaine condition', routing.next);
              if (routing.verifiedAt) detail(routeBox, 'Documentation vérifiée', officialDay(routing.verifiedAt));
              for (const [label, url] of [['Guide du raccordement', routing.docs], ['Preuve du raccordement', routing.proof]]) {
                if (typeof url === 'string') routeBox.append(link(label, url), element('br'));
              }
            }
          }
          box.append(link('Modèles et documentation', provider.modelDocs || provider.docs), element('br'),
            link('Catalogue ou console du fournisseur', provider.catalog));
          const explore = element('button', 'Voir les connecteurs');
          explore.type = 'button';
          explore.setAttribute('aria-label', 'Voir les connecteurs de ' + provider.name);
          explore.addEventListener('click', () => filterForProvider(provider.name));
          item.append(explore);
          return item;
        });
        const sources = data.sources.map(source => {
          const item = element('li');
          item.append(link(source.name, source.url), document.createTextNode(` · ${source.mode} · ${source.coverage}`));
          return item;
        });
        byId('laboProviders').replaceChildren(...providers);
        byId('laboCatalogSources').replaceChildren(...sources);
        catalogue = data;
        options('platform', data.providers.map(provider => provider.name));
        facetNames.forEach(key => options(key, data.entries.map(entry => entry[key])));
        renderResearch(data);
        snapshotKey = nextKey;
        renderEntries();
      }
      loadedAt = new Date();
      verifiedStatus.textContent = officialDay(data.verifiedAt);
      const registry = data.registry;
      const coverage = registry.status === 'SOURCE_COMPLETE' ? 'pagination parcourue' :
        registry.status === 'LIMIT_REACHED' ? 'limite de pagination atteinte' : 'couverture non confirmée';
      const registryDate = Date.parse(registry.checkedAt);
      const age = loadedAt.getTime() - registryDate;
      const registryAge = !Number.isFinite(age) || age < 0 ? 'date de consultation inconnue' :
        (age >= 2 * DAY ? 'instantané ancien (48 h ou plus)' : 'consulté depuis moins de 48 h');
      registryStatus.textContent = 'Registre : ' + coverage + ' · ' + registryAge +
        (Number.isFinite(age) && age >= 0 ? ' · ' + formatMoment.format(registryDate) : '') +
        '. Le registre public évolue ; une fiche ne confirme pas la compatibilité ni une installation.';
      renderFreshness('ready');
    } catch (error) {
      if (!catalogue) {
        catalogStatus.textContent = 'Catalogue indisponible.';
        if (privateCatalogue) byId('laboResearchStatus').textContent = 'Campus indisponible : ressource locale non lisible.';
      }
      renderFreshness(catalogue ? 'retained' : 'unavailable');
    } finally {
      loading = false;
    }
  }

  filters.addEventListener('submit', event => event.preventDefault());
  filters.addEventListener('input', () => { shown = PAGE_SIZE; renderEntries(); });
  reset.addEventListener('click', () => { filters.reset(); shown = PAGE_SIZE; renderEntries(); filters.elements.namedItem('query').focus(); });
  more.addEventListener('click', () => { shown += PAGE_SIZE; renderEntries(); });
  refresh.addEventListener('click', loadCatalogue);
  function readIfDue() {
    if ((admin.open || privateCatalogue) && document.visibilityState === 'visible' && Date.now() - requestedAt >= DAY) {
      loadCatalogue();
    }
  }
  admin.addEventListener('toggle', readIfDue);
  document.addEventListener('visibilitychange', readIfDue);
  readIfDue();
})();
