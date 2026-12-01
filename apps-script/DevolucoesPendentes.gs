const DEVOLUCOES_DESTINO = '1leMzHlVk5vF6fVaGCOoTc8uwa-_SeuVVrXbLls4zOQw';
const DEVOLUCOES_ABA = 'Importar SPX (Detalhes de ocorrências)';
const DEVOLUCOES_MARCACAO = 'PENDING_RETURNS_REQUEST';
const DEVOLUCOES_RECIBO = 'SPX_PENDING_RETURNS_LAST_APPEND';
const DEVOLUCOES_PRAZO_MS = 10 * 60 * 1000;

function onOpen() {
  SpreadsheetApp.getUi().createMenu('Devoluções Pendentes')
    .addItem('Abrir atualização', 'abrirAtualizacaoDevolucoes').addToUi();
}

function abrirAtualizacaoDevolucoes() {
  SpreadsheetApp.getUi().showSidebar(HtmlService.createHtmlOutput(`
    <style>body{font:14px Arial;padding:16px}button{padding:9px 14px}</style>
    <p>Atualizar base de devoluções pendentes</p>
    <button id="atualizar">Atualizar base</button>
    <p id="status" role="status"></p>
    <script>
      const button = document.getElementById('atualizar');
      const status = document.getElementById('status');
      button.onclick = () => {
        button.disabled = true;
        status.textContent = 'Registrando a solicitação…';
        google.script.run.withSuccessHandler(result => {
          status.textContent = result.created ? 'Solicitação registrada. Aguardando o Toolkit.' :
            'Já existe uma solicitação em andamento.';
          button.disabled = false;
        }).withFailureHandler(error => {
          status.textContent = error.message;
          button.disabled = false;
        }).marcarAtualizacaoDevolucoes();
      };
    </script>
  `).setTitle('Devoluções Pendentes'));
}

function marcarAtualizacaoDevolucoes() {
  return comFilaDevolucoes_((props, request) => enfileirarDevolucoes_(props, request));
}

function doPost(e) {
  try {
    const data = JSON.parse(e.postData.contents);
    const secret = PropertiesService.getScriptProperties().getProperty('PENDING_RETURNS_TOKEN');
    if (!secret || data.token !== secret) throw new Error('Credencial inválida.');

    if (data.action === 'ping') return respostaDevolucoes_({ ok: true });

    const result = comFilaDevolucoes_((props, request) => {
      if (data.action === 'enqueue') return enfileirarDevolucoes_(props, request);
      if (data.action === 'claim') {
        if (!request || request.done || request.expiresAt > Date.now()) return { request: null };
        request.lease = Utilities.getUuid();
        request.expiresAt = Date.now() + DEVOLUCOES_PRAZO_MS;
        props.setProperty(DEVOLUCOES_MARCACAO, JSON.stringify(request));
        return { request: { id: request.id, lease: request.lease } };
      }
      if (!request || request.id !== data.id || request.lease !== data.lease) {
        throw new Error('A solicitação pertence a outra execução.');
      }
      if (data.action === 'retry') {
        if (!request.done) {
          request.lease = '';
          request.expiresAt = Date.now() + 30000;
          props.setProperty(DEVOLUCOES_MARCACAO, JSON.stringify(request));
        }
        return {};
      }
      if (data.action !== 'append') throw new Error('Ação inválida.');
      if (request.done) return { inserted: request.inserted };

      const inserted = anexarDevolucoes_(request.id, data.headers, data.rows);
      props.setProperty(DEVOLUCOES_MARCACAO, JSON.stringify({ ...request, done: true, inserted }));
      return { inserted };
    });

    return respostaDevolucoes_({ ok: true, ...result });
  } catch (error) {
    return respostaDevolucoes_({ ok: false, error: String(error.message || error) });
  }
}

function comFilaDevolucoes_(action) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const props = PropertiesService.getScriptProperties();
    return action(props, JSON.parse(props.getProperty(DEVOLUCOES_MARCACAO) || 'null'));
  } finally {
    lock.releaseLock();
  }
}

function enfileirarDevolucoes_(props, request) {
  if (request && !request.done) return { created: false };
  props.setProperty(DEVOLUCOES_MARCACAO, JSON.stringify({ id: Utilities.getUuid(), expiresAt: 0 }));
  return { created: true };
}

function anexarDevolucoes_(id, headers, rows) {
  if (!Array.isArray(headers) || !headers.length || !Array.isArray(rows) ||
      rows.some(row => !Array.isArray(row) || row.length !== headers.length)) {
    throw new Error('A exportação tem colunas inválidas.');
  }

  const sheet = SpreadsheetApp.openById(DEVOLUCOES_DESTINO).getSheetByName(DEVOLUCOES_ABA);
  if (!sheet) throw new Error('Aba de destino não encontrada.');
  const sheetId = sheet.getSheetId();
  const recibo = sheet.getDeveloperMetadata().find(item => item.getKey() === DEVOLUCOES_RECIBO);
  if (recibo) {
    const [requestId, count] = recibo.getValue().split(':');
    if (requestId === id) return Number(count);
  }

  const normalize = value => String(value).trim().toLowerCase();
  const keys = headers.map(normalize);
  if (keys.some(key => !key) || new Set(keys).size !== keys.length) {
    throw new Error('Cabeçalho da exportação vazio ou duplicado.');
  }

  const empty = sheet.getLastRow() === 0;
  const columns = empty ? headers : sheet.getRange(1, 1, 1, sheet.getLastColumn()).getDisplayValues()[0];
  const targetKeys = columns.map(normalize);
  if (keys.some(key => targetKeys.indexOf(key) === -1 || targetKeys.indexOf(key) !== targetKeys.lastIndexOf(key))) {
    throw new Error('O cabeçalho da linha 1 do destino precisa conter cada coluna da exportação uma vez.');
  }
  const positions = targetKeys.map(key => keys.indexOf(key));
  const matrix = rows.map(row => positions.map(index => index < 0 ? '' : row[index]));
  if (empty) matrix.unshift(headers);

  const requests = [];
  if (matrix.length) {
    if (columns.length > sheet.getMaxColumns()) {
      requests.push({ appendDimension: { sheetId, dimension: 'COLUMNS', length: columns.length - sheet.getMaxColumns() } });
    }
    requests.push({ appendCells: {
      sheetId,
      rows: matrix.map(row => ({ values: row.map(value =>
        value === '' ? {} : { userEnteredValue: { stringValue: String(value) } }) })),
      fields: 'userEnteredValue'
    } });
  }

  // O recibo e o append são gravados na mesma operação atômica.
  const metadataValue = id + ':' + rows.length;
  requests.push(recibo
    ? { updateDeveloperMetadata: {
        dataFilters: [{ developerMetadataLookup: { metadataId: recibo.getId() } }],
        developerMetadata: { metadataValue },
        fields: 'metadataValue'
      } }
    : { createDeveloperMetadata: {
        developerMetadata: { metadataKey: DEVOLUCOES_RECIBO, metadataValue, location: { sheetId }, visibility: 'DOCUMENT' }
      } });
  Sheets.Spreadsheets.batchUpdate({ requests }, DEVOLUCOES_DESTINO);
  return rows.length;
}

function respostaDevolucoes_(data) {
  return ContentService.createTextOutput(JSON.stringify(data)).setMimeType(ContentService.MimeType.JSON);
}
