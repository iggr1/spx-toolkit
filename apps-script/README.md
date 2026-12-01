# Devoluções Pendentes

**Auto Tarefas → Devoluções Pendentes → Atualizar base** exporta os pedidos usando uma aba logada na SPX e envia os dados ao Web App já configurado. O resultado é anexado à aba **Importar SPX (Detalhes de ocorrências)**.

## Atualizar o Web App existente

1. Cole [DevolucoesPendentes.gs](DevolucoesPendentes.gs) no projeto Apps Script da implantação informada. Se já houver um `doPost` para outras tarefas, preserve-o e encaminhe a ação `appendPendingReturns` para `respostaDevolucoes_(receberDevolucoesPendentes_(payload))` dentro do tratamento de erros existente. Mantenha apenas uma função `doPost` no projeto.
2. Em **Serviços**, adicione **Google Sheets API**.
3. Em **Implantar → Gerenciar implantações**, edite a implantação existente e selecione **Nova versão** para manter a URL `/exec`. Configure o acesso para contas da Shopee. Use **Executar como o usuário que acessa** para que cada operador escreva com as próprias permissões. O operador precisa acessar o Web App com a conta Shopee, autorizar o script e ter permissão de edição no destino.
4. Com a versão atualizada do Toolkit e uma aba da SPX logada, clique em **Atualizar base**.

A linha 1 da aba de destino deve ter uma coluna para cada cabeçalho do CSV. A ordem pode variar. Em uma aba vazia, o primeiro envio inclui o cabeçalho.
