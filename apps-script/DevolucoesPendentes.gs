const DEVOLUCOES_DESTINO = '1leMzHlVk5vF6fVaGCOoTc8uwa-_SeuVVrXbLls4zOQw';
const DEVOLUCOES_ABA = 'Importar SPX (Detalhes de ocorrências)';
const DEVOLUCOES_RECIBO = 'SPX_PENDING_RETURNS_LAST_APPEND';

function doPost(e) {
  try {
    const payload = JSON.parse(e.postData.contents);
    return respostaDevolucoes_(receberDevolucoesPendentes_(payload));
  } catch (error) {
    return respostaDevolucoes_({ ok: false, error: String(error.message || error) });
  }
}

function receberDevolucoesPendentes_(payload) {
  const email = Session.getActiveUser().getEmail().toLowerCase();
  if (!email.endsWith('@shopee.com')) throw new Error('Use uma conta Google da Shopee.');
  if (payload?.action !== 'appendPendingReturns') throw new Error('Ação inválida.');
  const taskId = String(payload.taskId || '');
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(taskId)) throw new Error('ID da exportação inválido.');

  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const inserted = anexarDevolucoes_(taskId, payload.headers, payload.rows);
    return { ok: true, inserted };
  } finally {
    lock.releaseLock();
  }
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
