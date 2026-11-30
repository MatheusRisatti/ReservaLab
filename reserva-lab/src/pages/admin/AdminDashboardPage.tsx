import React, { useState, useEffect, useCallback } from 'react';
import { formatDurationSummary } from '../../utils/dateFormat';
import { api } from '../../services/api';
import { getApiErrorMessage } from '../../services/errors';
import { ItemImageInput } from '../../components/ItemImageInput';
import { getUploadedImageUrl } from '../../utils/itemMedia';

type Tab = 'operacional' | 'analise_pedidos' | 'equipamentos' | 'regras_usuarios' | 'historico';

const HISTORY_STATUS_LABEL: Record<string, { text: string; badge: string }> = {
  SCHEDULED: { text: 'Agendada', badge: 'badge' },
  ACTIVE_LOAN: { text: 'Em andamento', badge: 'badge badge-warning' },
  COMPLETED: { text: 'Concluída', badge: 'badge' },
  NO_SHOW: { text: 'Não compareceu', badge: 'badge badge-danger' },
  CANCELLED: { text: 'Cancelada', badge: 'badge badge-danger' },
};

interface Category {
  id: string;
  name: string;
  description?: string | null;
  _count?: { items: number };
}

interface Item {
  id: string;
  name: string;
  patrimony_code: string;
  quantity?: number;
  is_active: boolean;
  category_id: string;
  category: Category;
  image?: { updated_at: string } | null;
  maintenance?: Array<{ id: string; description: string; start_date: string; end_date?: string | null }>;
}

interface Reservation {
  id: string;
  expected_pickup_at: string;
  expected_return_at: string;
  status: string;
  approval_status?: 'NOT_REQUIRED' | 'PENDING' | 'APPROVED' | 'REJECTED';
  request_reason?: string | null;
  admin_decision_reason?: string | null;
  decided_at?: string | null;
  created_at?: string;
  user: {
    id: string;
    name: string;
    email: string;
    is_manually_blocked: boolean;
  };
  item: {
    id: string;
    name: string;
    patrimony_code: string;
    category?: { name: string };
  };
  loan?: {
    id: string;
    actual_pickup_at: string;
    actual_return_at?: string | null;
    return_observation?: string | null;
  } | null;
}

interface SystemSettings {
  id: string;
  max_rent_days: number;
  max_concurrent_items: number;
}

interface AdminUser {
  id: string;
  name: string;
  email: string;
  role: string;
  is_manually_blocked: boolean;
  active_reservations_count: number;
  dynamic_status: 'LIBERADO' | 'BLOQUEADO' | 'LIMITE_ATINGIDO';
  status_reason: string;
}

function formatDateTimePt(iso: string): string {
  return new Date(iso).toLocaleString('pt-BR', {
    dateStyle: 'short',
    timeStyle: 'short',
  });
}

export const AdminDashboardPage: React.FC = () => {
  const [activeTab, setActiveTab] = useState<Tab>('operacional');
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const [initialLoaded, setInitialLoaded] = useState<boolean>(false);
  const [message, setMessage] = useState<{ text: string; type: 'success' | 'error' } | null>(null);

  // Dados operacionais
  const [pickups, setPickups] = useState<Reservation[]>([]);
  const [returns, setReturns] = useState<Reservation[]>([]);

  // Dados de análise de pedidos de prazo maior
  const [extensionRequests, setExtensionRequests] = useState<Reservation[]>([]);
  const [rejectingRequestId, setRejectingRequestId] = useState<string | null>(null);
  const [rejectReasonMap, setRejectReasonMap] = useState<Record<string, string>>({});
  const [approveNoteMap, setApproveNoteMap] = useState<Record<string, string>>({});
  const [rejectHighlightId, setRejectHighlightId] = useState<string | null>(null);
  const [reviewingId, setReviewingId] = useState<string | null>(null);

  // Dados de equipamentos e categorias
  const [items, setItems] = useState<Item[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [itemSearch, setItemSearch] = useState<string>('');

  // Dados de regras e usuários
  const [settings, setSettings] = useState<SystemSettings>({ id: '', max_rent_days: 14, max_concurrent_items: 3 });
  const [users, setUsers] = useState<AdminUser[]>([]);

  // Histórico
  const [history, setHistory] = useState<Reservation[]>([]);
  const [historyFilterStatus, setHistoryFilterStatus] = useState<string>('');

  // Modais de Operação
  const [returnModal, setReturnModal] = useState<{ isOpen: boolean; reservationId: string; itemName: string } | null>(null);
  const [returnObservation, setReturnObservation] = useState<string>('');

  // Modais de Criação
  const [newItemModal, setNewItemModal] = useState<boolean>(false);
  const [newItemName, setNewItemName] = useState<string>('');
  const [newItemPatrimony, setNewItemPatrimony] = useState<string>('');
  const [newItemCategory, setNewItemCategory] = useState<string>('');
  const [newItemImage, setNewItemImage] = useState<File | null>(null);
  const [editItemImage, setEditItemImage] = useState<File | null>(null);
  const [editItemRemoveImage, setEditItemRemoveImage] = useState<boolean>(false);

  const [newCatModal, setNewCatModal] = useState<boolean>(false);
  const [newCatName, setNewCatName] = useState<string>('');
  const [newCatDesc, setNewCatDesc] = useState<string>('');

  // Modais de Edição
  const [editItemModal, setEditItemModal] = useState<{ id: string; name: string; category_id: string; image_url: string | null } | null>(null);
  const [editCatModal, setEditCatModal] = useState<{ id: string; name: string; description: string } | null>(null);

  // Modal de Manutenção
  const [maintenanceModal, setMaintenanceModal] = useState<{ isOpen: boolean; itemId: string; itemName: string } | null>(null);
  const [maintenanceDesc, setMaintenanceDesc] = useState<string>('');

  const showFeedback = (text: string, type: 'success' | 'error') => {
    setMessage({ text, type });
    setTimeout(() => setMessage(null), 4500);
  };

  const loadOperacional = useCallback(async () => {
    try {
      const [pickupsRes, returnsRes] = await Promise.all([
        api.get('/api/admin/dashboard/daily-pickups'),
        api.get('/api/admin/dashboard/daily-returns'),
      ]);
      setPickups(pickupsRes.data.pickups || []);
      setReturns(returnsRes.data.returns || []);
    } catch (err: unknown) {
      showFeedback(getApiErrorMessage(err, 'Erro ao carregar dados operacionais'), 'error');
    }
  }, []);

  const loadExtensionRequests = useCallback(async () => {
    try {
      const res = await api.get('/api/admin/extension-requests');
      setExtensionRequests(res.data.requests || []);
    } catch (err: unknown) {
      showFeedback(getApiErrorMessage(err, 'Erro ao carregar solicitações de prazo maior'), 'error');
    }
  }, []);

  const loadEquipamentos = useCallback(async () => {
    try {
      const [itemsRes, catsRes] = await Promise.all([
        api.get('/api/admin/items'),
        api.get('/api/admin/categories'),
      ]);
      setItems(itemsRes.data.items || []);
      setCategories(catsRes.data.categories || []);
      if (catsRes.data.categories?.length > 0) {
        setNewItemCategory((prev) => prev || catsRes.data.categories[0].id);
      }
    } catch (err: unknown) {
      showFeedback(getApiErrorMessage(err, 'Erro ao carregar equipamentos'), 'error');
    }
  }, []);

  const loadRegrasEUsuarios = useCallback(async () => {
    try {
      const [settingsRes, usersRes] = await Promise.all([
        api.get('/api/admin/settings'),
        api.get('/api/admin/users'),
      ]);
      if (settingsRes.data.settings) {
        setSettings(settingsRes.data.settings);
      }
      setUsers(usersRes.data.users || []);
    } catch (err: unknown) {
      showFeedback(getApiErrorMessage(err, 'Erro ao carregar regras e usuários'), 'error');
    }
  }, []);

  const loadHistorico = useCallback(async () => {
    try {
      const res = await api.get('/api/admin/loans/history');
      setHistory(res.data.history || []);
    } catch (err: unknown) {
      showFeedback(getApiErrorMessage(err, 'Erro ao carregar histórico geral'), 'error');
    }
  }, []);

  const refreshAllData = useCallback(async () => {
    setIsRefreshing(true);
    await Promise.allSettled([
      loadOperacional(),
      loadExtensionRequests(),
      loadEquipamentos(),
      loadRegrasEUsuarios(),
      loadHistorico(),
    ]);
    setIsRefreshing(false);
    setInitialLoaded(true);
  }, [loadOperacional, loadExtensionRequests, loadEquipamentos, loadRegrasEUsuarios, loadHistorico]);

  useEffect(() => {
    let active = true;
    void Promise.resolve()
      .then(() =>
        Promise.allSettled([
          loadOperacional(),
          loadExtensionRequests(),
          loadEquipamentos(),
          loadRegrasEUsuarios(),
          loadHistorico(),
        ])
      )
      .then(() => {
        if (active) {
          setInitialLoaded(true);
        }
      });
    return () => {
      active = false;
    };
  }, [loadOperacional, loadExtensionRequests, loadEquipamentos, loadRegrasEUsuarios, loadHistorico]);

  // Ações Operacionais
  const handleConfirmPickup = async (reservationId: string) => {
    try {
      await api.post('/api/admin/loans/pickup', { reservation_id: reservationId });
      showFeedback('Retirada confirmada com sucesso! Empréstimo ativo.', 'success');
      loadOperacional();
      loadHistorico();
    } catch (err: unknown) {
      showFeedback(getApiErrorMessage(err, 'Falha ao confirmar retirada'), 'error');
    }
  };

  const handleMarkNoShow = async (reservationId: string) => {
    if (!window.confirm('Marcar esta reserva como Não Comparecimento (No-Show)?')) return;
    try {
      await api.patch(`/api/admin/reservations/${reservationId}/no-show`);
      showFeedback('Reserva marcada como não comparecimento.', 'success');
      loadOperacional();
      loadHistorico();
    } catch (err: unknown) {
      showFeedback(getApiErrorMessage(err, 'Falha ao registrar não comparecimento'), 'error');
    }
  };

  const handleConfirmReturn = async () => {
    if (!returnModal) return;
    try {
      await api.post(`/api/admin/loans/${returnModal.reservationId}/return`, {
        return_observation: returnObservation.trim() || null,
      });
      showFeedback('Devolução concluída com sucesso!', 'success');
      setReturnModal(null);
      setReturnObservation('');
      loadOperacional();
      loadHistorico();
    } catch (err: unknown) {
      showFeedback(getApiErrorMessage(err, 'Falha ao registrar devolução'), 'error');
    }
  };

  // Ações de Análise de Pedidos de Prazo Maior
  const handleApproveRequest = async (reservationId: string) => {
    setReviewingId(reservationId);
    try {
      const note = approveNoteMap[reservationId]?.trim() || null;
      await api.patch(`/api/admin/extension-requests/${reservationId}/review`, {
        action: 'APPROVE',
        decision_reason: note,
      });
      showFeedback('Solicitação de prazo maior APROVADA! O usuário solicitante já pode visualizar o resultado.', 'success');
      setRejectingRequestId(null);
      await Promise.all([loadExtensionRequests(), loadOperacional(), loadHistorico()]);
    } catch (err: unknown) {
      showFeedback(getApiErrorMessage(err, 'Erro ao aprovar solicitação'), 'error');
    } finally {
      setReviewingId(null);
    }
  };

  const handleRejectRequest = async (reservationId: string) => {
    const reason = (rejectReasonMap[reservationId] || '').trim();
    if (reason.length < 3) {
      setRejectHighlightId(reservationId);
      showFeedback('Preencha a justificativa obrigatória para reprovar a solicitação.', 'error');
      return;
    }

    setReviewingId(reservationId);
    try {
      await api.patch(`/api/admin/extension-requests/${reservationId}/review`, {
        action: 'REJECT',
        decision_reason: reason,
      });
      showFeedback('Solicitação REPROVADA e justificativa enviada ao usuário solicitante. O equipamento foi liberado.', 'success');
      setRejectingRequestId(null);
      setRejectHighlightId(null);
      await Promise.all([loadExtensionRequests(), loadOperacional(), loadHistorico(), loadRegrasEUsuarios()]);
    } catch (err: unknown) {
      showFeedback(getApiErrorMessage(err, 'Erro ao reprovar solicitação'), 'error');
    } finally {
      setReviewingId(null);
    }
  };

  // Ações de Equipamentos
  const handleUpdateItemQuantity = async (itemId: string, itemName: string, nextQuantity: number) => {
    if (nextQuantity < 1) return;
    try {
      await api.patch(`/api/admin/items/${itemId}/quantity`, { quantity: nextQuantity });
      setItems((prev) =>
        prev.map((it) => (it.id === itemId ? { ...it, quantity: nextQuantity } : it))
      );
      showFeedback(`Quantidade de "${itemName}" atualizada para ${nextQuantity} unidade(s)!`, 'success');
    } catch (err: unknown) {
      showFeedback(getApiErrorMessage(err, 'Erro ao alterar quantidade do equipamento'), 'error');
    }
  };

  const handleToggleItemStatus = async (itemId: string, currentStatus: boolean) => {
    try {
      await api.patch(`/api/admin/items/${itemId}/status`, { is_active: !currentStatus });
      showFeedback(`Equipamento ${!currentStatus ? 'ativado' : 'desativado'} com sucesso!`, 'success');
      loadEquipamentos();
    } catch (err: unknown) {
      showFeedback(getApiErrorMessage(err, 'Erro ao alterar status'), 'error');
    }
  };

  const uploadItemImage = (itemId: string, file: File) =>
    api.put(`/api/admin/items/${itemId}/image`, file, { headers: { 'Content-Type': 'image/png' } });

  const handleCreateItem = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await api.post('/api/admin/items', {
        name: newItemName,
        patrimony_code: newItemPatrimony,
        category_id: newItemCategory,
      });
      if (newItemImage) {
        try {
          await uploadItemImage(res.data.item.id, newItemImage);
        } catch (imgErr: unknown) {
          showFeedback(`Equipamento cadastrado, mas a imagem falhou: ${getApiErrorMessage(imgErr, 'erro no envio')}`, 'error');
          setNewItemModal(false);
          setNewItemName('');
          setNewItemPatrimony('');
          setNewItemImage(null);
          loadEquipamentos();
          return;
        }
      }
      showFeedback('Equipamento cadastrado com sucesso!', 'success');
      setNewItemModal(false);
      setNewItemName('');
      setNewItemPatrimony('');
      setNewItemImage(null);
      loadEquipamentos();
    } catch (err: unknown) {
      showFeedback(getApiErrorMessage(err, 'Erro ao cadastrar equipamento'), 'error');
    }
  };

  const handleUpdateItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editItemModal) return;
    try {
      await api.put(`/api/admin/items/${editItemModal.id}`, {
        name: editItemModal.name,
        category_id: editItemModal.category_id,
      });
      if (editItemImage) {
        await uploadItemImage(editItemModal.id, editItemImage);
      } else if (editItemRemoveImage && editItemModal.image_url) {
        await api.delete(`/api/admin/items/${editItemModal.id}/image`);
      }
      showFeedback('Equipamento atualizado com sucesso!', 'success');
      setEditItemModal(null);
      loadEquipamentos();
    } catch (err: unknown) {
      showFeedback(getApiErrorMessage(err, 'Erro ao atualizar equipamento'), 'error');
    }
  };

  const handleCreateCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.post('/api/admin/categories', {
        name: newCatName,
        description: newCatDesc.trim() || null,
      });
      showFeedback('Categoria cadastrada com sucesso!', 'success');
      setNewCatModal(false);
      setNewCatName('');
      setNewCatDesc('');
      loadEquipamentos();
    } catch (err: unknown) {
      showFeedback(getApiErrorMessage(err, 'Erro ao cadastrar categoria'), 'error');
    }
  };

  const handleUpdateCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editCatModal) return;
    try {
      await api.put(`/api/admin/categories/${editCatModal.id}`, {
        name: editCatModal.name,
        description: editCatModal.description.trim() || null,
      });
      showFeedback('Categoria atualizada com sucesso!', 'success');
      setEditCatModal(null);
      loadEquipamentos();
    } catch (err: unknown) {
      showFeedback(getApiErrorMessage(err, 'Erro ao atualizar categoria'), 'error');
    }
  };

  const handleDeleteCategory = async (catId: string) => {
    if (!window.confirm('Tem certeza que deseja remover esta categoria?')) return;
    try {
      await api.delete(`/api/admin/categories/${catId}`);
      showFeedback('Categoria removida com sucesso!', 'success');
      loadEquipamentos();
    } catch (err: unknown) {
      showFeedback(getApiErrorMessage(err, 'Erro ao remover categoria'), 'error');
    }
  };

  const handleSendToMaintenance = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!maintenanceModal) return;
    try {
      await api.post(`/api/admin/items/${maintenanceModal.itemId}/maintenance`, {
        description: maintenanceDesc,
      });
      showFeedback('Equipamento enviado para manutenção!', 'success');
      setMaintenanceModal(null);
      setMaintenanceDesc('');
      loadEquipamentos();
    } catch (err: unknown) {
      showFeedback(getApiErrorMessage(err, 'Erro ao registrar manutenção'), 'error');
    }
  };

  const handleConcludeMaintenance = async (maintenanceId: string) => {
    try {
      await api.patch(`/api/admin/maintenance/${maintenanceId}/conclude`);
      showFeedback('Manutenção concluída com sucesso! Equipamento liberado.', 'success');
      loadEquipamentos();
    } catch (err: unknown) {
      showFeedback(getApiErrorMessage(err, 'Erro ao concluir manutenção'), 'error');
    }
  };

  // Ações de Regras e Usuários
  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.put('/api/admin/settings', {
        max_rent_days: Number(settings.max_rent_days),
        max_concurrent_items: Number(settings.max_concurrent_items),
      });
      showFeedback(
        `Tempo limite de reserva atualizado para ${settings.max_rent_days} dias (e limite de ${settings.max_concurrent_items} itens simultâneos)!`,
        'success'
      );
    } catch (err: unknown) {
      showFeedback(getApiErrorMessage(err, 'Erro ao atualizar parâmetros'), 'error');
    }
  };

  const handleToggleUserBlock = async (userId: string) => {
    try {
      await api.patch(`/api/admin/users/${userId}/toggle-block`);
      showFeedback('Status de bloqueio do usuário alterado com sucesso!', 'success');
      loadRegrasEUsuarios();
    } catch (err: unknown) {
      showFeedback(getApiErrorMessage(err, 'Erro ao alterar bloqueio'), 'error');
    }
  };

  const filteredItems = items.filter((it) => {
    const q = itemSearch.toLowerCase();
    return (
      it.name.toLowerCase().includes(q) ||
      it.patrimony_code.toLowerCase().includes(q) ||
      (it.category?.name && it.category.name.toLowerCase().includes(q))
    );
  });

  const filteredHistory = history.filter((h) => {
    if (!historyFilterStatus) return true;
    return h.status === historyFilterStatus;
  });

  const pendingRequests = extensionRequests.filter((r) => r.approval_status === 'PENDING');
  const decidedRequests = extensionRequests.filter((r) => r.approval_status !== 'PENDING');

  return (
    <div style={{ maxWidth: '1200px', margin: '2rem auto', padding: '0 1.5rem' }}>
      <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '1rem', marginBottom: '2rem' }}>
        <div>
          <h1 style={{ fontSize: '1.875rem', fontWeight: 700, margin: 0, color: 'var(--text)' }}>
            Painel de Gestão Administrativa
          </h1>
          <p style={{ color: 'var(--muted)', marginTop: '0.25rem' }}>
            Controle diário de separação, entregas, devoluções, análise de pedidos de prazo maior e parâmetros globais.
          </p>
        </div>
        <button
          type="button"
          className="btn btn-outline"
          onClick={refreshAllData}
          disabled={isRefreshing}
          style={{ fontSize: '0.85rem', padding: '0.4rem 0.85rem' }}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem' }}>
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M21 12a9 9 0 0 1-15.5 6.2M3 12A9 9 0 0 1 18.5 5.8" />
              <path d="M18.5 2v4h-4M5.5 22v-4h4" />
            </svg>
            {isRefreshing ? 'Sincronizando...' : 'Sincronizar'}
          </span>
        </button>
      </header>

      {message && (
        <div
          style={{
            padding: '1rem',
            marginBottom: '1.5rem',
            borderRadius: '8px',
            backgroundColor: message.type === 'success' ? 'var(--soft)' : 'var(--danger-soft)',
            color: message.type === 'success' ? 'var(--primary)' : 'var(--danger)',
            border: `1px solid ${message.type === 'success' ? 'var(--border)' : 'var(--danger)'}`,
            fontWeight: 500,
          }}
        >
          {message.text}
        </div>
      )}

      {/* Navegação por Abas */}
      <nav style={{ display: 'flex', gap: '0.5rem', borderBottom: '2px solid var(--border)', marginBottom: '2rem', flexWrap: 'wrap' }}>
        <button
          type="button"
          onClick={() => setActiveTab('operacional')}
          style={{
            padding: '0.75rem 1.15rem',
            border: 'none',
            background: 'none',
            cursor: 'pointer',
            fontWeight: 600,
            borderBottom: activeTab === 'operacional' ? '3px solid var(--primary)' : '3px solid transparent',
            color: activeTab === 'operacional' ? 'var(--primary)' : 'var(--muted)',
          }}
        >
          Painel Operacional Diário
          {pickups.length > 0 && <span className="badge" style={{ marginLeft: '0.5rem', fontSize: '0.75rem' }}>{pickups.length}</span>}
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('analise_pedidos')}
          style={{
            padding: '0.75rem 1.15rem',
            border: 'none',
            background: 'none',
            cursor: 'pointer',
            fontWeight: 600,
            borderBottom: activeTab === 'analise_pedidos' ? '3px solid var(--primary)' : '3px solid transparent',
            color: activeTab === 'analise_pedidos' ? 'var(--primary)' : 'var(--muted)',
          }}
        >
          Análise de Pedidos & Tempo Limite
          {pendingRequests.length > 0 && (
            <span className="badge badge-warning" style={{ marginLeft: '0.5rem', fontSize: '0.75rem', fontWeight: 700 }}>
              {pendingRequests.length} pendente{pendingRequests.length === 1 ? '' : 's'}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('equipamentos')}
          style={{
            padding: '0.75rem 1.15rem',
            border: 'none',
            background: 'none',
            cursor: 'pointer',
            fontWeight: 600,
            borderBottom: activeTab === 'equipamentos' ? '3px solid var(--primary)' : '3px solid transparent',
            color: activeTab === 'equipamentos' ? 'var(--primary)' : 'var(--muted)',
          }}
        >
          Equipamentos & Categorias
          <span className="badge" style={{ marginLeft: '0.5rem', fontSize: '0.75rem' }}>{items.length}</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('regras_usuarios')}
          style={{
            padding: '0.75rem 1.15rem',
            border: 'none',
            background: 'none',
            cursor: 'pointer',
            fontWeight: 600,
            borderBottom: activeTab === 'regras_usuarios' ? '3px solid var(--primary)' : '3px solid transparent',
            color: activeTab === 'regras_usuarios' ? 'var(--primary)' : 'var(--muted)',
          }}
        >
          Regras & Gestão de Usuários
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('historico')}
          style={{
            padding: '0.75rem 1.15rem',
            border: 'none',
            background: 'none',
            cursor: 'pointer',
            fontWeight: 600,
            borderBottom: activeTab === 'historico' ? '3px solid var(--primary)' : '3px solid transparent',
            color: activeTab === 'historico' ? 'var(--primary)' : 'var(--muted)',
          }}
        >
          Histórico Geral
        </button>
      </nav>

      {!initialLoaded && isRefreshing && (
        <p style={{ color: 'var(--muted)', padding: '1rem 0' }}>Conectando ao banco de dados...</p>
      )}

      {/* ABA 1: PAINEL OPERACIONAL DIÁRIO */}
      {activeTab === 'operacional' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '2.5rem' }}>
          {/* Alerta Rápido caso existam solicitações de prazo maior pendentes */}
          {pendingRequests.length > 0 && (
            <div
              className="alert"
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: '1rem',
                borderLeft: '4px solid var(--warning)',
                backgroundColor: 'var(--warning-soft)',
              }}
            >
              <div>
                <strong>⏳ Você possui {pendingRequests.length} solicitação(ões) de prazo maior aguardando análise!</strong>
                <p style={{ fontSize: '0.86rem', color: 'var(--muted)', marginTop: '0.15rem' }}>
                  Avalie a justificativa dos usuários para aprovar a reserva estendida ou reprovar liberando o equipamento.
                </p>
              </div>
              <button
                type="button"
                className="btn"
                onClick={() => setActiveTab('analise_pedidos')}
              >
                Analisar Pedidos Agora →
              </button>
            </div>
          )}

          {/* Seção Retiradas */}
          <section>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
              <div>
                <h2 style={{ fontSize: '1.25rem', fontWeight: 600, margin: 0 }}>Ativos a Serem Separados / Retiradas de Hoje</h2>
                <p style={{ color: 'var(--muted)', fontSize: '0.9rem', margin: 0 }}>
                  Reservas com status AGENDADO para retirada na data de hoje ou pendentes.
                </p>
              </div>
              <span className="badge">{pickups.length} pendente(s)</span>
            </div>

            {pickups.length === 0 ? (
              <p style={{ color: 'var(--muted)', fontStyle: 'italic' }}>Nenhuma retirada prevista no momento.</p>
            ) : (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(340px, 1fr))', gap: '1rem' }}>
                {pickups.map((p) => (
                  <div
                    key={p.id}
                    style={{
                      backgroundColor: 'var(--surface)',
                      padding: '1.25rem',
                      borderRadius: '8px',
                      border: '1px solid var(--border)',
                      boxShadow: 'var(--shadow)',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.5rem' }}>
                      <strong style={{ fontSize: '1.1rem' }}>{p.item.name}</strong>
                      <span className="badge" style={{ fontSize: '0.75rem' }}>{p.item.patrimony_code}</span>
                    </div>
                    <p style={{ margin: '0.25rem 0', color: 'var(--muted)', fontSize: '0.85rem' }}>
                      Solicitante: <strong>{p.user.name}</strong> ({p.user.email})
                    </p>
                    <p style={{ margin: '0.25rem 0', color: 'var(--muted)', fontSize: '0.85rem' }}>
                      Retirada Prevista: {new Date(p.expected_pickup_at).toLocaleString()}
                    </p>
                    <p style={{ margin: '0.25rem 0', color: 'var(--muted)', fontSize: '0.85rem' }}>
                      Devolução Prevista: {new Date(p.expected_return_at).toLocaleDateString()}
                    </p>
                    <div style={{ display: 'flex', gap: '0.5rem', marginTop: '1rem' }}>
                      <button
                        type="button"
                        className="btn"
                        style={{ flex: 1, padding: '0.5rem', fontSize: '0.9rem' }}
                        onClick={() => handleConfirmPickup(p.id)}
                      >
                        Confirmar Retirada
                      </button>
                      <button
                        type="button"
                        className="btn btn-outline"
                        style={{ padding: '0.5rem', fontSize: '0.9rem', color: 'var(--danger)', borderColor: 'var(--danger)' }}
                        onClick={() => handleMarkNoShow(p.id)}
                      >
                        Não Compareceu
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Seção Devoluções */}
          <section>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
              <div>
                <h2 style={{ fontSize: '1.25rem', fontWeight: 600, margin: 0 }}>Devoluções do Dia e Empréstimos Ativos</h2>
                <p style={{ color: 'var(--muted)', fontSize: '0.9rem', margin: 0 }}>
                  Itens atualmente emprestados com prazo de devolução.
                </p>
              </div>
              <span className="badge">{returns.length} ativo(s)</span>
            </div>

            {returns.length === 0 ? (
              <p style={{ color: 'var(--muted)', fontStyle: 'italic' }}>Nenhum empréstimo com devolução pendente no momento.</p>
            ) : (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(340px, 1fr))', gap: '1rem' }}>
                {returns.map((r) => {
                  const isOverdue = new Date(r.expected_return_at) < new Date();
                  return (
                    <div
                      key={r.id}
                      style={{
                        backgroundColor: 'var(--surface)',
                        padding: '1.25rem',
                        borderRadius: '8px',
                        border: isOverdue ? '1px solid var(--danger)' : '1px solid var(--border)',
                        boxShadow: 'var(--shadow)',
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.5rem' }}>
                        <strong style={{ fontSize: '1.1rem' }}>{r.item.name}</strong>
                        {isOverdue && <span className="badge badge-danger">EM ATRASO</span>}
                      </div>
                      <p style={{ margin: '0.25rem 0', color: 'var(--muted)', fontSize: '0.85rem' }}>
                        Patrimônio: <strong>{r.item.patrimony_code}</strong>
                      </p>
                      <p style={{ margin: '0.25rem 0', color: 'var(--muted)', fontSize: '0.85rem' }}>
                        Responsável: <strong>{r.user.name}</strong> ({r.user.email})
                      </p>
                      <p style={{ margin: '0.25rem 0', color: 'var(--muted)', fontSize: '0.85rem' }}>
                        Retirado em: {r.loan?.actual_pickup_at ? new Date(r.loan.actual_pickup_at).toLocaleString() : '-'}
                      </p>
                      <p style={{ margin: '0.25rem 0', color: isOverdue ? 'var(--danger)' : 'var(--muted)', fontSize: '0.85rem', fontWeight: isOverdue ? 600 : 400 }}>
                        Devolução Prevista: {new Date(r.expected_return_at).toLocaleDateString()}
                      </p>
                      <button
                        type="button"
                        className="btn"
                        style={{ width: '100%', marginTop: '1rem', padding: '0.5rem', fontSize: '0.9rem' }}
                        onClick={() => setReturnModal({ isOpen: true, reservationId: r.id, itemName: r.item.name })}
                      >
                        Registrar Devolução
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      )}

      {/* ABA 2: ANÁLISE DE PEDIDOS DE PRAZO MAIOR E GERENCIAMENTO DE TEMPO LIMITE */}
      {activeTab === 'analise_pedidos' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '2.25rem' }}>
          {/* Card de Gerenciamento Rápido do Tempo Limite de Reserva */}
          <section className="card" style={{ padding: '1.5rem' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '1rem', marginBottom: '1rem' }}>
              <div>
                <h2 style={{ fontSize: '1.25rem', fontWeight: 700, margin: 0 }}>
                  ⏱️ Gerenciar Tempo Limite Padrão de Reserva
                </h2>
                <p style={{ color: 'var(--muted)', fontSize: '0.9rem', marginTop: '0.25rem' }}>
                  Ao selecionar o dia de retirada, o calendário do usuário trava automaticamente a devolução dentro deste prazo máximo. Para prazos superiores, o usuário precisa clicar em <strong>"Solicitar prazo maior"</strong> e enviar uma justificativa para análise abaixo.
                </p>
              </div>
              <span className="badge" style={{ fontSize: '0.88rem', padding: '0.3rem 0.85rem', fontWeight: 700 }}>
                Limite atual: {settings.max_rent_days} {settings.max_rent_days === 1 ? 'dia' : 'dias'}
              </span>
            </div>

            <form
              onSubmit={handleSaveSettings}
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                gap: '1rem',
                alignItems: 'flex-end',
                padding: '1rem',
                borderRadius: '12px',
                backgroundColor: 'var(--soft)',
              }}
            >
              <div style={{ flex: '1 1 220px' }}>
                <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 650, marginBottom: '0.3rem' }}>
                  Intervalo máximo de reserva padrão (em dias):
                </label>
                <input
                  type="number"
                  min="1"
                  max="365"
                  className="input"
                  value={settings.max_rent_days}
                  onChange={(e) => setSettings({ ...settings, max_rent_days: parseInt(e.target.value, 10) || 1 })}
                  required
                />
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.3rem' }}>
                <span style={{ fontSize: '0.78rem', color: 'var(--muted)', fontWeight: 600 }}>Atalhos rápidos:</span>
                <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
                  {[3, 7, 14, 30].map((presetDays) => (
                    <button
                      key={presetDays}
                      type="button"
                      className={settings.max_rent_days === presetDays ? 'btn' : 'btn btn-outline'}
                      style={{ padding: '0.45rem 0.75rem', fontSize: '0.82rem' }}
                      onClick={() => setSettings({ ...settings, max_rent_days: presetDays })}
                    >
                      {presetDays} dias
                    </button>
                  ))}
                </div>
              </div>

              <button type="submit" className="btn" style={{ padding: '0.6rem 1.35rem', fontWeight: 650 }}>
                Salvar Tempo Limite
              </button>
            </form>
          </section>

          {/* Fila Pendente de Análise de Pedidos */}
          <section>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
              <div>
                <h2 style={{ fontSize: '1.25rem', fontWeight: 700, margin: 0 }}>
                  📋 Solicitações de Prazo Maior Pendentes de Análise
                </h2>
                <p style={{ color: 'var(--muted)', fontSize: '0.9rem', margin: 0 }}>
                  Verifique os dados do solicitante, o período exato (data a data e tempo total) e a justificativa antes de aprovar ou reprovar.
                </p>
              </div>
              <span className="badge badge-warning">{pendingRequests.length} aguardando decisão</span>
            </div>

            {pendingRequests.length === 0 ? (
              <div className="card" style={{ padding: '2rem', textAlign: 'center' }}>
                <p className="muted">Nenhuma solicitação de prazo maior pendente de análise no momento.</p>
              </div>
            ) : (
              <div style={{ display: 'grid', gap: '1.1rem' }}>
                {pendingRequests.map((req) => {
                  const isRejectOpen = rejectingRequestId === req.id;
                  const isHighlighted = rejectHighlightId === req.id;
                  const rejectReason = rejectReasonMap[req.id] || '';
                  const approveNote = approveNoteMap[req.id] || '';
                  const isBusy = reviewingId === req.id;

                  return (
                    <article
                      key={req.id}
                      className="card"
                      style={{
                        borderLeft: '4px solid var(--warning)',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '1rem',
                      }}
                    >
                      {/* Cabeçalho: Dados do Equipamento e do Usuário */}
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '1rem' }}>
                        <div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.3rem' }}>
                            <span className="badge badge-warning">⏳ Aguardando Análise</span>
                            <span className="badge">{req.item.patrimony_code}</span>
                            {req.item.category?.name && (
                              <span className="muted" style={{ fontSize: '0.8rem' }}>
                                · {req.item.category.name}
                              </span>
                            )}
                          </div>
                          <h3 style={{ margin: 0, fontSize: '1.2rem' }}>{req.item.name}</h3>
                        </div>

                        <div
                          style={{
                            padding: '0.6rem 0.9rem',
                            borderRadius: '10px',
                            backgroundColor: 'var(--soft)',
                            fontSize: '0.85rem',
                          }}
                        >
                          <div style={{ fontSize: '0.74rem', textTransform: 'uppercase', color: 'var(--muted)', fontWeight: 700 }}>
                            👤 Dados do Usuário Solicitante
                          </div>
                          <div style={{ fontWeight: 700, color: 'var(--text)' }}>{req.user.name}</div>
                          <div style={{ color: 'var(--muted)' }}>{req.user.email}</div>
                        </div>
                      </div>

                      {/* Dados do Período: Data a Data e Tempo Total */}
                      <div
                        style={{
                          display: 'grid',
                          gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))',
                          gap: '0.85rem',
                          padding: '0.85rem 1rem',
                          borderRadius: '10px',
                          backgroundColor: 'var(--page)',
                          border: '1px solid var(--border)',
                          fontSize: '0.88rem',
                        }}
                      >
                        <div>
                          <span className="muted" style={{ display: 'block', fontSize: '0.75rem', fontWeight: 600 }}>
                            📅 Data e Hora de Retirada
                          </span>
                          <strong>{formatDateTimePt(req.expected_pickup_at)}</strong>
                        </div>
                        <div>
                          <span className="muted" style={{ display: 'block', fontSize: '0.75rem', fontWeight: 600 }}>
                            📅 Data e Hora de Devolução
                          </span>
                          <strong>{formatDateTimePt(req.expected_return_at)}</strong>
                        </div>
                        <div>
                          <span className="muted" style={{ display: 'block', fontSize: '0.75rem', fontWeight: 600 }}>
                            ⏱️ Tempo Total Solicitado
                          </span>
                          <strong style={{ color: 'var(--primary)', fontSize: '0.98rem' }}>
                            {formatDurationSummary(req.expected_pickup_at, req.expected_return_at)}
                          </strong>
                          <span style={{ display: 'block', fontSize: '0.75rem', color: 'var(--muted)' }}>
                            (Limite padrão: {settings.max_rent_days} dias)
                          </span>
                        </div>
                      </div>

                      {/* Justificativa do Usuário */}
                      <div
                        style={{
                          padding: '0.85rem 1rem',
                          borderRadius: '10px',
                          backgroundColor: 'var(--soft)',
                          borderLeft: '3px solid var(--primary)',
                        }}
                      >
                        <div style={{ fontSize: '0.76rem', fontWeight: 700, textTransform: 'uppercase', color: 'var(--muted)', marginBottom: '0.25rem' }}>
                          💬 Justificativa apresentada pelo usuário:
                        </div>
                        <p style={{ margin: 0, fontSize: '0.92rem', fontWeight: 500 }}>
                          "{req.request_reason || 'Sem justificativa informada'}"
                        </p>
                      </div>

                      {/* Área de Decisão: Aprovar ou Reprovar com Justificativa Obrigatória */}
                      {!isRejectOpen ? (
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem' }}>
                          <input
                            type="text"
                            className="input"
                            placeholder="Observação opcional para aprovação (ex.: Devolver no laboratório B)..."
                            value={approveNote}
                            onChange={(e) =>
                              setApproveNoteMap((prev) => ({ ...prev, [req.id]: e.target.value }))
                            }
                            style={{ flex: '1 1 260px', fontSize: '0.85rem', padding: '0.5rem 0.75rem' }}
                          />
                          <div style={{ display: 'flex', gap: '0.6rem' }}>
                            <button
                              type="button"
                              className="btn btn-outline"
                              disabled={isBusy}
                              onClick={() => {
                                setRejectingRequestId(req.id);
                                setRejectHighlightId(null);
                              }}
                              style={{
                                borderColor: 'var(--danger)',
                                color: 'var(--danger)',
                                fontWeight: 650,
                              }}
                            >
                              ❌ Reprovar Solicitação
                            </button>
                            <button
                              type="button"
                              className="btn"
                              disabled={isBusy}
                              onClick={() => handleApproveRequest(req.id)}
                              style={{ fontWeight: 650 }}
                            >
                              {isBusy ? 'Processando...' : '✅ Aprovar Solicitação'}
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div
                          style={{
                            padding: '1rem',
                            borderRadius: '10px',
                            backgroundColor: 'var(--danger-soft)',
                            border: '1px solid var(--danger)',
                          }}
                        >
                          <label style={{ display: 'block', fontSize: '0.86rem', fontWeight: 700, color: 'var(--danger)', marginBottom: '0.4rem' }}>
                            Motivo / Justificativa da Reprovação (obrigatório — será exibido ao usuário solicitante):
                          </label>
                          <textarea
                            rows={3}
                            className="input"
                            placeholder="Explique ao usuário o motivo da reprovação (ex.: Equipamento será utilizado na aula prática da turma de Engenharia na segunda semana)..."
                            value={rejectReason}
                            onChange={(e) => {
                              setRejectReasonMap((prev) => ({ ...prev, [req.id]: e.target.value }));
                              setRejectHighlightId(null);
                            }}
                            style={{
                              marginBottom: '0.75rem',
                              borderColor: isHighlighted ? 'var(--danger)' : undefined,
                              boxShadow: isHighlighted
                                ? '0 0 0 3px color-mix(in srgb, var(--danger), transparent 72%)'
                                : undefined,
                            }}
                          />
                          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.6rem' }}>
                            <button
                              type="button"
                              className="btn btn-outline"
                              disabled={isBusy}
                              onClick={() => {
                                setRejectingRequestId(null);
                                setRejectHighlightId(null);
                              }}
                            >
                              Voltar
                            </button>
                            <button
                              type="button"
                              className="btn"
                              disabled={isBusy}
                              onClick={() => handleRejectRequest(req.id)}
                              style={{
                                backgroundColor: 'var(--danger)',
                                color: '#fff',
                                fontWeight: 650,
                              }}
                            >
                              {isBusy ? 'Enviando...' : 'Confirmar Reprovação e Notificar Usuário'}
                            </button>
                          </div>
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            )}
          </section>

          {/* Histórico de Solicitações já Analisadas */}
          {decidedRequests.length > 0 && (
            <section>
              <h3 style={{ fontSize: '1.1rem', fontWeight: 700, marginBottom: '0.75rem' }}>
                Histórico de Solicitações de Prazo Maior Analisadas ({decidedRequests.length})
              </h3>
              <div style={{ display: 'grid', gap: '0.75rem' }}>
                {decidedRequests.map((req) => {
                  const approved = req.approval_status === 'APPROVED';
                  return (
                    <div
                      key={req.id}
                      className="card"
                      style={{
                        padding: '1rem 1.25rem',
                        borderLeft: `4px solid ${approved ? 'var(--primary)' : 'var(--danger)'}`,
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'flex-start',
                        flexWrap: 'wrap',
                        gap: '1rem',
                        fontSize: '0.86rem',
                      }}
                    >
                      <div style={{ flex: '1 1 300px' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.25rem' }}>
                          <span className={approved ? 'badge' : 'badge badge-danger'}>
                            {approved ? '✅ Aprovada' : '❌ Reprovada'}
                          </span>
                          <strong>{req.item.name}</strong>
                          <span className="muted">({req.item.patrimony_code})</span>
                        </div>
                        <div className="muted">
                          Usuário: <strong>{req.user.name}</strong> ({req.user.email}) · Período:{' '}
                          {formatDateTimePt(req.expected_pickup_at)} até {formatDateTimePt(req.expected_return_at)} (
                          <strong>{formatDurationSummary(req.expected_pickup_at, req.expected_return_at)}</strong>)
                        </div>
                        {req.request_reason && (
                          <div style={{ marginTop: '0.3rem' }}>
                            <span className="muted">Pedido do usuário:</span> "{req.request_reason}"
                          </div>
                        )}
                        {req.admin_decision_reason && (
                          <div style={{ marginTop: '0.2rem', fontWeight: 600, color: approved ? 'var(--primary)' : 'var(--danger)' }}>
                            Resposta do Admin: "{req.admin_decision_reason}"
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}
        </div>
      )}

      {/* ABA 3: EQUIPAMENTOS E CATEGORIAS */}
      {activeTab === 'equipamentos' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '2.5rem' }}>
          {/* Seção Equipamentos */}
          <section>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '1rem', marginBottom: '1rem' }}>
              <div>
                <h2 style={{ fontSize: '1.25rem', fontWeight: 600, margin: 0 }}>Catálogo de Equipamentos</h2>
                <p style={{ color: 'var(--muted)', fontSize: '0.9rem', margin: 0 }}>Gerencie itens, código de patrimônio e manutenções.</p>
              </div>
              <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'center' }}>
                <input
                  type="text"
                  placeholder="Buscar por nome ou patrimônio..."
                  value={itemSearch}
                  onChange={(e) => setItemSearch(e.target.value)}
                  style={{ padding: '0.5rem 0.75rem', borderRadius: '6px', border: '1px solid var(--border)', fontSize: '0.85rem' }}
                />
                <button type="button" className="btn" onClick={() => setNewItemModal(true)}>
                  + Novo Equipamento
                </button>
              </div>
            </div>

            <div style={{ overflowX: 'auto', backgroundColor: 'var(--surface)', borderRadius: '8px', border: '1px solid var(--border)' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '0.9rem' }}>
                <thead>
                  <tr style={{ borderBottom: '1px solid var(--border)', backgroundColor: 'var(--soft)' }}>
                    <th style={{ padding: '0.75rem 1rem' }}>Nome</th>
                    <th style={{ padding: '0.75rem 1rem' }}>Patrimônio</th>
                    <th style={{ padding: '0.75rem 1rem' }}>Categoria</th>
                    <th style={{ padding: '0.75rem 1rem' }}>Quantidade</th>
                    <th style={{ padding: '0.75rem 1rem' }}>Status</th>
                    <th style={{ padding: '0.75rem 1rem' }}>Ações</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredItems.map((it) => {
                    const activeMaint = it.maintenance && it.maintenance.length > 0 ? it.maintenance[0] : null;
                    const currentQty = it.quantity ?? 1;
                    return (
                      <tr key={it.id} style={{ borderBottom: '1px solid var(--border)' }}>
                        <td style={{ padding: '0.75rem 1rem', fontWeight: 500 }}>{it.name}</td>
                        <td style={{ padding: '0.75rem 1rem' }}><code>{it.patrimony_code}</code></td>
                        <td style={{ padding: '0.75rem 1rem' }}>{it.category?.name || '-'}</td>
                        <td style={{ padding: '0.75rem 1rem' }}>
                          <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem', backgroundColor: 'var(--page)', padding: '0.2rem 0.35rem', borderRadius: '8px', border: '1px solid var(--border)' }}>
                            <button
                              type="button"
                              className="btn btn-outline"
                              disabled={currentQty <= 1}
                              onClick={() => handleUpdateItemQuantity(it.id, it.name, currentQty - 1)}
                              title="Diminuir quantidade"
                              style={{ padding: '0.1rem 0.45rem', fontSize: '0.85rem', lineHeight: 1.1, borderRadius: '6px' }}
                            >
                              −
                            </button>
                            <strong style={{ minWidth: '38px', textAlign: 'center', fontSize: '0.85rem', fontVariantNumeric: 'tabular-nums' }}>
                              {currentQty} un.
                            </strong>
                            <button
                              type="button"
                              className="btn"
                              onClick={() => handleUpdateItemQuantity(it.id, it.name, currentQty + 1)}
                              title="Adicionar mais uma unidade deste equipamento"
                              style={{ padding: '0.1rem 0.45rem', fontSize: '0.85rem', lineHeight: 1.1, borderRadius: '6px', fontWeight: 700 }}
                            >
                              +
                            </button>
                          </div>
                        </td>
                        <td style={{ padding: '0.75rem 1rem' }}>
                          {activeMaint ? (
                            <span className="badge badge-warning">Em Manutenção</span>
                          ) : it.is_active ? (
                            <span className="badge">Ativo</span>
                          ) : (
                            <span className="badge badge-danger">Inativo</span>
                          )}
                        </td>
                        <td style={{ padding: '0.75rem 1rem' }}>
                          <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                            <button
                              type="button"
                              className="btn btn-outline"
                              style={{ padding: '0.25rem 0.5rem', fontSize: '0.8rem' }}
                              onClick={() => { setEditItemImage(null); setEditItemRemoveImage(false); setEditItemModal({ id: it.id, name: it.name, category_id: it.category_id, image_url: getUploadedImageUrl(it) }); }}
                            >
                              Editar
                            </button>
                            <button
                              type="button"
                              className="btn btn-outline"
                              style={{ padding: '0.25rem 0.5rem', fontSize: '0.8rem' }}
                              onClick={() => handleToggleItemStatus(it.id, it.is_active)}
                            >
                              {it.is_active ? 'Desativar' : 'Ativar'}
                            </button>
                            {activeMaint ? (
                              <button
                                type="button"
                                className="btn"
                                style={{ padding: '0.25rem 0.5rem', fontSize: '0.8rem' }}
                                onClick={() => handleConcludeMaintenance(activeMaint.id)}
                              >
                                Concluir Manutenção
                              </button>
                            ) : (
                              <button
                                type="button"
                                className="btn btn-outline"
                                style={{ padding: '0.25rem 0.5rem', fontSize: '0.8rem' }}
                                onClick={() => setMaintenanceModal({ isOpen: true, itemId: it.id, itemName: it.name })}
                              >
                                Manutenção
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>

          {/* Seção Categorias */}
          <section>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
              <div>
                <h2 style={{ fontSize: '1.25rem', fontWeight: 600, margin: 0 }}>Categorias de Equipamentos</h2>
                <p style={{ color: 'var(--muted)', fontSize: '0.9rem', margin: 0 }}>Agrupamentos do catálogo.</p>
              </div>
              <button type="button" className="btn" onClick={() => setNewCatModal(true)}>
                + Nova Categoria
              </button>
            </div>

            <div style={{ overflowX: 'auto', backgroundColor: 'var(--surface)', borderRadius: '8px', border: '1px solid var(--border)' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '0.9rem' }}>
                <thead>
                  <tr style={{ borderBottom: '1px solid var(--border)', backgroundColor: 'var(--soft)' }}>
                    <th style={{ padding: '0.75rem 1rem' }}>Nome</th>
                    <th style={{ padding: '0.75rem 1rem' }}>Descrição</th>
                    <th style={{ padding: '0.75rem 1rem' }}>Itens Cadastrados</th>
                    <th style={{ padding: '0.75rem 1rem' }}>Ações</th>
                  </tr>
                </thead>
                <tbody>
                  {categories.map((c) => (
                    <tr key={c.id} style={{ borderBottom: '1px solid var(--border)' }}>
                      <td style={{ padding: '0.75rem 1rem', fontWeight: 600 }}>{c.name}</td>
                      <td style={{ padding: '0.75rem 1rem', color: 'var(--muted)' }}>{c.description || '-'}</td>
                      <td style={{ padding: '0.75rem 1rem' }}>{c._count?.items ?? 0}</td>
                      <td style={{ padding: '0.75rem 1rem' }}>
                        <div style={{ display: 'flex', gap: '0.5rem' }}>
                          <button
                            type="button"
                            className="btn btn-outline"
                            style={{ padding: '0.25rem 0.5rem', fontSize: '0.8rem' }}
                            onClick={() => setEditCatModal({ id: c.id, name: c.name, description: c.description || '' })}
                          >
                            Editar
                          </button>
                          <button
                            type="button"
                            className="btn btn-outline"
                            style={{ padding: '0.25rem 0.5rem', fontSize: '0.8rem', color: 'var(--danger)', borderColor: 'var(--danger)' }}
                            onClick={() => handleDeleteCategory(c.id)}
                          >
                            Excluir
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {/* ABA 4: REGRAS E GESTÃO DE USUÁRIOS */}
      {activeTab === 'regras_usuarios' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '2.5rem' }}>
          {/* Seção Regras Globais */}
          <section style={{ backgroundColor: 'var(--surface)', padding: '1.5rem', borderRadius: '8px', border: '1px solid var(--border)', boxShadow: 'var(--shadow)' }}>
            <h2 style={{ fontSize: '1.25rem', fontWeight: 600, marginBottom: '0.25rem' }}>Regras Globais e Tempo Limite de Reserva (SystemSettings)</h2>
            <p style={{ color: 'var(--muted)', fontSize: '0.9rem', marginBottom: '1.25rem' }}>
              Defina o intervalo máximo padrão de reserva (que trava os dias disponíveis no calendário de devolução do usuário) e o limite de itens simultâneos.
            </p>
            <form onSubmit={handleSaveSettings} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '1rem', alignItems: 'flex-end' }}>
              <div>
                <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '0.25rem' }}>
                  Tempo Limite Máximo por Reserva (dias):
                </label>
                <input
                  type="number"
                  min="1"
                  value={settings.max_rent_days}
                  onChange={(e) => setSettings({ ...settings, max_rent_days: parseInt(e.target.value, 10) || 1 })}
                  style={{ width: '100%', padding: '0.5rem', borderRadius: '6px', border: '1px solid var(--border)' }}
                  required
                />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '0.25rem' }}>
                  Itens Simultâneos por Usuário (max_concurrent_items):
                </label>
                <input
                  type="number"
                  min="1"
                  value={settings.max_concurrent_items}
                  onChange={(e) => setSettings({ ...settings, max_concurrent_items: parseInt(e.target.value, 10) || 1 })}
                  style={{ width: '100%', padding: '0.5rem', borderRadius: '6px', border: '1px solid var(--border)' }}
                  required
                />
              </div>
              <button type="submit" className="btn" style={{ padding: '0.55rem 1.25rem' }}>
                Salvar Parâmetros
              </button>
            </form>
          </section>

          {/* Seção Gestão de Usuários */}
          <section>
            <div style={{ marginBottom: '1rem' }}>
              <h2 style={{ fontSize: '1.25rem', fontWeight: 600, margin: 0 }}>Gestão de Usuários e Penalidades</h2>
              <p style={{ color: 'var(--muted)', fontSize: '0.9rem', margin: 0 }}>
                Visualize o status dinâmico calculado (Liberado, Bloqueado, Limite Atingido) e aplique bloqueio manual.
              </p>
            </div>

            <div style={{ overflowX: 'auto', backgroundColor: 'var(--surface)', borderRadius: '8px', border: '1px solid var(--border)' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '0.9rem' }}>
                <thead>
                  <tr style={{ borderBottom: '1px solid var(--border)', backgroundColor: 'var(--soft)' }}>
                    <th style={{ padding: '0.75rem 1rem' }}>Nome</th>
                    <th style={{ padding: '0.75rem 1rem' }}>E-mail</th>
                    <th style={{ padding: '0.75rem 1rem' }}>Perfil</th>
                    <th style={{ padding: '0.75rem 1rem' }}>Empréstimos Ativos</th>
                    <th style={{ padding: '0.75rem 1rem' }}>Status Dinâmico</th>
                    <th style={{ padding: '0.75rem 1rem' }}>Ações</th>
                  </tr>
                </thead>
                <tbody>
                  {users.map((u) => (
                    <tr key={u.id} style={{ borderBottom: '1px solid var(--border)' }}>
                      <td style={{ padding: '0.75rem 1rem', fontWeight: 600 }}>{u.name}</td>
                      <td style={{ padding: '0.75rem 1rem' }}>{u.email}</td>
                      <td style={{ padding: '0.75rem 1rem' }}><code>{u.role}</code></td>
                      <td style={{ padding: '0.75rem 1rem' }}>{u.active_reservations_count}</td>
                      <td style={{ padding: '0.75rem 1rem' }}>
                        {u.dynamic_status === 'BLOQUEADO' && (
                          <span className="badge badge-danger" title={u.status_reason}>Bloqueado</span>
                        )}
                        {u.dynamic_status === 'LIMITE_ATINGIDO' && (
                          <span className="badge badge-warning" title={u.status_reason}>Limite Atingido</span>
                        )}
                        {u.dynamic_status === 'LIBERADO' && (
                          <span className="badge" title={u.status_reason}>Liberado</span>
                        )}
                      </td>
                      <td style={{ padding: '0.75rem 1rem' }}>
                        <button
                          type="button"
                          className={u.is_manually_blocked ? 'btn' : 'btn btn-outline'}
                          style={{
                            padding: '0.25rem 0.5rem',
                            fontSize: '0.8rem',
                            ...(u.is_manually_blocked
                              ? {}
                              : { color: 'var(--danger)', borderColor: 'var(--danger)' }),
                          }}
                          onClick={() => handleToggleUserBlock(u.id)}
                        >
                          {u.is_manually_blocked ? 'Desbloquear' : 'Bloquear Manualmente'}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {/* ABA 5: HISTÓRICO GERAL */}
      {activeTab === 'historico' && (
        <section>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem', flexWrap: 'wrap', gap: '1rem' }}>
            <div>
              <h2 style={{ fontSize: '1.25rem', fontWeight: 600, margin: 0 }}>Histórico Consolidado de Reservas e Empréstimos</h2>
              <p style={{ color: 'var(--muted)', fontSize: '0.9rem', margin: 0 }}>Rastreabilidade de todas as movimentações acadêmicas.</p>
            </div>
            <select
              className="input"
              aria-label="Filtrar histórico por status"
              value={historyFilterStatus}
              onChange={(e) => setHistoryFilterStatus(e.target.value)}
              style={{ width: 'auto', minWidth: '220px', fontSize: '0.9rem' }}
            >
              <option value="">Todos os status</option>
              <option value="SCHEDULED">Agendada</option>
              <option value="ACTIVE_LOAN">Em andamento (retirada)</option>
              <option value="COMPLETED">Concluída (devolvida)</option>
              <option value="NO_SHOW">Não compareceu</option>
              <option value="CANCELLED">Cancelada</option>
            </select>
          </div>

          <div style={{ overflowX: 'auto', backgroundColor: 'var(--surface)', borderRadius: '8px', border: '1px solid var(--border)' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '0.85rem' }}>
              <thead>
                <tr style={{ borderBottom: '1px solid var(--border)', backgroundColor: 'var(--soft)' }}>
                  <th style={{ padding: '0.75rem 1rem' }}>Item</th>
                  <th style={{ padding: '0.75rem 1rem' }}>Patrimônio</th>
                  <th style={{ padding: '0.75rem 1rem' }}>Solicitante</th>
                  <th style={{ padding: '0.75rem 1rem' }}>Período Previsto</th>
                  <th style={{ padding: '0.75rem 1rem' }}>Retirada / Devolução Real</th>
                  <th style={{ padding: '0.75rem 1rem' }}>Status</th>
                  <th style={{ padding: '0.75rem 1rem' }}>Observação Devolução</th>
                </tr>
              </thead>
              <tbody>
                {filteredHistory.map((h) => (
                  <tr key={h.id} style={{ borderBottom: '1px solid var(--border)' }}>
                    <td style={{ padding: '0.75rem 1rem', fontWeight: 600 }}>{h.item.name}</td>
                    <td style={{ padding: '0.75rem 1rem' }}><code>{h.item.patrimony_code}</code></td>
                    <td style={{ padding: '0.75rem 1rem' }}>{h.user.name}</td>
                    <td style={{ padding: '0.75rem 1rem' }}>
                      {new Date(h.expected_pickup_at).toLocaleDateString()} a {new Date(h.expected_return_at).toLocaleDateString()}
                    </td>
                    <td style={{ padding: '0.75rem 1rem' }}>
                      {h.loan?.actual_pickup_at ? new Date(h.loan.actual_pickup_at).toLocaleDateString() : '-'}
                      {' / '}
                      {h.loan?.actual_return_at ? new Date(h.loan.actual_return_at).toLocaleDateString() : '-'}
                    </td>
                    <td style={{ padding: '0.75rem 1rem' }}>
                      <span className={HISTORY_STATUS_LABEL[h.status]?.badge ?? 'badge'}>
                        {HISTORY_STATUS_LABEL[h.status]?.text ?? h.status}
                      </span>
                    </td>
                    <td style={{ padding: '0.75rem 1rem', color: 'var(--muted)' }}>
                      {h.loan?.return_observation || '-'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* MODAL: REGISTRAR DEVOLUÇÃO */}
      {returnModal && (
        <div style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 100 }}>
          <div style={{ backgroundColor: 'var(--surface)', padding: '2rem', borderRadius: '8px', maxWidth: '500px', width: '90%', border: '1px solid var(--border)' }}>
            <h3 style={{ marginTop: 0 }}>Registrar Devolução: {returnModal.itemName}</h3>
            <p style={{ color: 'var(--muted)', fontSize: '0.9rem' }}>
              Preencha observações sobre o estado de devolução do equipamento (ex: avarias, ausência de cabos, peças faltando).
            </p>
            <textarea
              rows={4}
              value={returnObservation}
              onChange={(e) => setReturnObservation(e.target.value)}
              placeholder="Ex: Item devolvido em perfeito estado físico e funcional..."
              style={{ width: '100%', padding: '0.5rem', borderRadius: '6px', border: '1px solid var(--border)', marginBottom: '1.25rem' }}
            />
            <div style={{ display: 'flex', gap: '0.75rem', justifyContent: 'flex-end' }}>
              <button type="button" className="btn btn-outline" onClick={() => setReturnModal(null)}>Cancelar</button>
              <button type="button" className="btn" onClick={handleConfirmReturn}>Confirmar Devolução</button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: NOVO EQUIPAMENTO */}
      {newItemModal && (
        <div style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 100 }}>
          <div style={{ backgroundColor: 'var(--surface)', padding: '2rem', borderRadius: '8px', maxWidth: '500px', width: '90%', border: '1px solid var(--border)' }}>
            <h3 style={{ marginTop: 0 }}>Cadastrar Novo Equipamento</h3>
            <form onSubmit={handleCreateItem}>
              <div style={{ marginBottom: '1rem' }}>
                <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '0.25rem' }}>Nome do Equipamento:</label>
                <input
                  type="text"
                  value={newItemName}
                  onChange={(e) => setNewItemName(e.target.value)}
                  placeholder="Ex: Dell Inspiron 15"
                  required
                  style={{ width: '100%', padding: '0.5rem', borderRadius: '6px', border: '1px solid var(--border)' }}
                />
              </div>
              <div style={{ marginBottom: '1rem' }}>
                <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '0.25rem' }}>Código de Patrimônio (Único):</label>
                <input
                  type="text"
                  value={newItemPatrimony}
                  onChange={(e) => setNewItemPatrimony(e.target.value)}
                  placeholder="Ex: PAT-00123"
                  required
                  style={{ width: '100%', padding: '0.5rem', borderRadius: '6px', border: '1px solid var(--border)' }}
                />
              </div>
              <div style={{ marginBottom: '1rem' }}>
                <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '0.25rem' }}>Imagem (PNG):</label>
                <ItemImageInput file={newItemImage} onChange={setNewItemImage} onError={(m) => showFeedback(m, 'error')} />
              </div>
              <div style={{ marginBottom: '1.5rem' }}>
                <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '0.25rem' }}>Categoria:</label>
                <select
                  value={newItemCategory}
                  onChange={(e) => setNewItemCategory(e.target.value)}
                  required
                  style={{ width: '100%', padding: '0.5rem', borderRadius: '6px', border: '1px solid var(--border)' }}
                >
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </select>
              </div>
              <div style={{ display: 'flex', gap: '0.75rem', justifyContent: 'flex-end' }}>
                <button type="button" className="btn btn-outline" onClick={() => setNewItemModal(false)}>Cancelar</button>
                <button type="submit" className="btn">Cadastrar Equipamento</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: EDITAR EQUIPAMENTO */}
      {editItemModal && (
        <div style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 100 }}>
          <div style={{ backgroundColor: 'var(--surface)', padding: '2rem', borderRadius: '8px', maxWidth: '500px', width: '90%', border: '1px solid var(--border)' }}>
            <h3 style={{ marginTop: 0 }}>Editar Equipamento</h3>
            <form onSubmit={handleUpdateItem}>
              <div style={{ marginBottom: '1rem' }}>
                <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '0.25rem' }}>Nome do Equipamento:</label>
                <input
                  type="text"
                  value={editItemModal.name}
                  onChange={(e) => setEditItemModal({ ...editItemModal, name: e.target.value })}
                  required
                  style={{ width: '100%', padding: '0.5rem', borderRadius: '6px', border: '1px solid var(--border)' }}
                />
              </div>
              <div style={{ marginBottom: '1rem' }}>
                <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '0.25rem' }}>Imagem (PNG):</label>
                <ItemImageInput
                  file={editItemImage}
                  currentUrl={editItemRemoveImage ? null : editItemModal.image_url}
                  onChange={(f) => { setEditItemImage(f); if (f) setEditItemRemoveImage(false); }}
                  onError={(m) => showFeedback(m, 'error')}
                />
                {editItemModal.image_url && !editItemImage && (
                  <label style={{ display: 'flex', gap: '0.4rem', alignItems: 'center', fontSize: '0.8rem', marginTop: '0.5rem' }}>
                    <input type="checkbox" checked={editItemRemoveImage} onChange={(e) => setEditItemRemoveImage(e.target.checked)} />
                    Remover imagem atual
                  </label>
                )}
              </div>
              <div style={{ marginBottom: '1.5rem' }}>
                <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '0.25rem' }}>Categoria:</label>
                <select
                  value={editItemModal.category_id}
                  onChange={(e) => setEditItemModal({ ...editItemModal, category_id: e.target.value })}
                  required
                  style={{ width: '100%', padding: '0.5rem', borderRadius: '6px', border: '1px solid var(--border)' }}
                >
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </select>
              </div>
              <div style={{ display: 'flex', gap: '0.75rem', justifyContent: 'flex-end' }}>
                <button type="button" className="btn btn-outline" onClick={() => setEditItemModal(null)}>Cancelar</button>
                <button type="submit" className="btn">Salvar Alterações</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: NOVA CATEGORIA */}
      {newCatModal && (
        <div style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 100 }}>
          <div style={{ backgroundColor: 'var(--surface)', padding: '2rem', borderRadius: '8px', maxWidth: '500px', width: '90%', border: '1px solid var(--border)' }}>
            <h3 style={{ marginTop: 0 }}>Cadastrar Nova Categoria</h3>
            <form onSubmit={handleCreateCategory}>
              <div style={{ marginBottom: '1rem' }}>
                <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '0.25rem' }}>Nome da Categoria:</label>
                <input
                  type="text"
                  value={newCatName}
                  onChange={(e) => setNewCatName(e.target.value)}
                  placeholder="Ex: Câmeras e Filmadoras"
                  required
                  style={{ width: '100%', padding: '0.5rem', borderRadius: '6px', border: '1px solid var(--border)' }}
                />
              </div>
              <div style={{ marginBottom: '1.5rem' }}>
                <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '0.25rem' }}>Descrição:</label>
                <textarea
                  rows={3}
                  value={newCatDesc}
                  onChange={(e) => setNewCatDesc(e.target.value)}
                  placeholder="Descrição da categoria (opcional)"
                  style={{ width: '100%', padding: '0.5rem', borderRadius: '6px', border: '1px solid var(--border)' }}
                />
              </div>
              <div style={{ display: 'flex', gap: '0.75rem', justifyContent: 'flex-end' }}>
                <button type="button" className="btn btn-outline" onClick={() => setNewCatModal(false)}>Cancelar</button>
                <button type="submit" className="btn">Cadastrar Categoria</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: EDITAR CATEGORIA */}
      {editCatModal && (
        <div style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 100 }}>
          <div style={{ backgroundColor: 'var(--surface)', padding: '2rem', borderRadius: '8px', maxWidth: '500px', width: '90%', border: '1px solid var(--border)' }}>
            <h3 style={{ marginTop: 0 }}>Editar Categoria</h3>
            <form onSubmit={handleUpdateCategory}>
              <div style={{ marginBottom: '1rem' }}>
                <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '0.25rem' }}>Nome da Categoria:</label>
                <input
                  type="text"
                  value={editCatModal.name}
                  onChange={(e) => setEditCatModal({ ...editCatModal, name: e.target.value })}
                  required
                  style={{ width: '100%', padding: '0.5rem', borderRadius: '6px', border: '1px solid var(--border)' }}
                />
              </div>
              <div style={{ marginBottom: '1.5rem' }}>
                <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '0.25rem' }}>Descrição:</label>
                <textarea
                  rows={3}
                  value={editCatModal.description}
                  onChange={(e) => setEditCatModal({ ...editCatModal, description: e.target.value })}
                  style={{ width: '100%', padding: '0.5rem', borderRadius: '6px', border: '1px solid var(--border)' }}
                />
              </div>
              <div style={{ display: 'flex', gap: '0.75rem', justifyContent: 'flex-end' }}>
                <button type="button" className="btn btn-outline" onClick={() => setEditCatModal(null)}>Cancelar</button>
                <button type="submit" className="btn">Salvar Alterações</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: ENVIAR PARA MANUTENÇÃO */}
      {maintenanceModal && (
        <div style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 100 }}>
          <div style={{ backgroundColor: 'var(--surface)', padding: '2rem', borderRadius: '8px', maxWidth: '500px', width: '90%', border: '1px solid var(--border)' }}>
            <h3 style={{ marginTop: 0 }}>Enviar para Manutenção: {maintenanceModal.itemName}</h3>
            <form onSubmit={handleSendToMaintenance}>
              <div style={{ marginBottom: '1.5rem' }}>
                <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: '0.25rem' }}>Motivo / Descrição do Problema:</label>
                <textarea
                  rows={3}
                  value={maintenanceDesc}
                  onChange={(e) => setMaintenanceDesc(e.target.value)}
                  placeholder="Ex: Manutenção preventiva semestral / troca de conector HDMI"
                  required
                  style={{ width: '100%', padding: '0.5rem', borderRadius: '6px', border: '1px solid var(--border)' }}
                />
              </div>
              <div style={{ display: 'flex', gap: '0.75rem', justifyContent: 'flex-end' }}>
                <button type="button" className="btn btn-outline" onClick={() => setMaintenanceModal(null)}>Cancelar</button>
                <button type="submit" className="btn">Confirmar Envio</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
