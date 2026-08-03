# Segurança — Casa em Dia

- O frontend usa somente a chave pública (`publishable`) da Supabase.
- Nenhuma chave `secret` ou `service_role` pode ser incluída no navegador.
- Todas as tabelas financeiras têm Row Level Security (RLS) ativada.
- Visitantes anônimos não recebem acesso às tabelas da Família Couto Dias.
- Somente os e-mails previamente autorizados podem entrar no espaço compartilhado da família.
- Convites por link não liberam os dados: o banco exige uma senha cadastrada antes de criar o vínculo familiar.
- Cada registro pertence a uma família e só pode ser lido por membros autenticados.
- Alterações e exclusões são limitadas ao criador do registro ou aos administradores da família.
- Os campos financeiros têm validações de tipo, tamanho, valor e parcelamento no banco.
- Funções privilegiadas usam `security definer` com `search_path` vazio e nomes totalmente qualificados.
- Novas tabelas e funções devem seguir o princípio de menor privilégio.
