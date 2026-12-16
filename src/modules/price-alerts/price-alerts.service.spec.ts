import { BusinessException } from '../../common/exceptions/business.exception.js';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import { Prisma, TradeStatus } from '../../generated/prisma/client.js';
import { ChartsService } from '../charts/charts.service.js';
import { StockErrors } from '../stocks/stocks.errors.js';
import { PriceAlertErrors } from './price-alerts.errors.js';
import { PriceAlertsService } from './price-alerts.service.js';

const USER_ID = 7;
const CREATE_DATE = new Date('2026-10-28T01:00:00.000Z');

describe('PriceAlertsService', () => {
  const stock = { findFirst: vi.fn() };
  const priceAlert = {
    create: vi.fn(),
    findFirst: vi.fn(),
    findMany: vi.fn(),
    update: vi.fn(),
    deleteMany: vi.fn(),
  };
  const prisma = { stock, priceAlert } as unknown as PrismaService;
  const charts = { getDailySummaries: vi.fn() };
  const service = new PriceAlertsService(
    prisma,
    charts as unknown as ChartsService,
  );

  const stockOf = (overrides: Record<string, unknown> = {}) => ({
    id: 1,
    name: 'PLI',
    basePrice: 5_000n,
    tradeStatus: TradeStatus.ACTIVE,
    priceTickSize: 10n,
    minOrderPrice: 100n,
    ...overrides,
  });

  const alertOf = (overrides: Record<string, unknown> = {}) => ({
    id: 12,
    userId: USER_ID,
    stockId: 1,
    targetPrice: 7_000n,
    isActive: true,
    requiresPriceReentry: false,
    version: 0n,
    triggeredDate: null,
    createDate: CREATE_DATE,
    modifiedDate: CREATE_DATE,
    ...overrides,
  });

  /** 상품별 현재가를 정한다. */
  const currentPrices = (prices: Record<number, number>) =>
    charts.getDailySummaries.mockImplementation((stocks: { id: number }[]) =>
      Promise.resolve(
        new Map(
          stocks.map(({ id }) => [
            id,
            { stockId: id, currentPrice: prices[id] },
          ]),
        ),
      ),
    );

  const duplicateError = () =>
    new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
      code: 'P2002',
      clientVersion: 'test',
    });

  const errorOf = async (promise: Promise<unknown>) => {
    try {
      await promise;
    } catch (error) {
      return error as BusinessException;
    }
    throw new Error('예외가 발생하지 않았습니다.');
  };

  beforeEach(() => {
    vi.clearAllMocks();
    stock.findFirst.mockResolvedValue(stockOf());
    currentPrices({ 1: 6_750 });
    priceAlert.create.mockImplementation(({ data }) =>
      Promise.resolve(alertOf({ ...data })),
    );
  });

  describe('createAlert', () => {
    it('알림을 만들고 현재가와 함께 돌려준다', async () => {
      const result = await service.createAlert(USER_ID, {
        stockId: 1,
        targetPrice: 7_000,
      });

      expect(priceAlert.create).toHaveBeenCalledWith({
        data: { userId: USER_ID, stockId: 1, targetPrice: 7_000n },
      });
      expect(result).toEqual({
        alertId: 12,
        stockId: 1,
        stockName: 'PLI',
        targetPrice: 7_000,
        currentPrice: 6_750,
        isActive: true,
        triggeredDate: null,
        createDate: CREATE_DATE,
      });
    });

    it('현재가보다 낮은 가격도 설정할 수 있다', async () => {
      await service.createAlert(USER_ID, { stockId: 1, targetPrice: 6_000 });

      expect(priceAlert.create).toHaveBeenCalled();
    });

    it('거래 중지된 상품에도 설정할 수 있다', async () => {
      stock.findFirst.mockResolvedValue(
        stockOf({ tradeStatus: TradeStatus.PAUSED }),
      );

      await service.createAlert(USER_ID, { stockId: 1, targetPrice: 7_000 });

      expect(priceAlert.create).toHaveBeenCalled();
    });

    it('없거나 삭제된 상품이면 거부한다', async () => {
      stock.findFirst.mockResolvedValue(null);

      const error = await errorOf(
        service.createAlert(USER_ID, { stockId: 1, targetPrice: 7_000 }),
      );

      expect(stock.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: 1, isDeleted: false } }),
      );
      expect(error.error).toBe(StockErrors.NOT_FOUND);
    });

    it.each([TradeStatus.PENDING, TradeStatus.CLOSED])(
      '%s 상품이면 거부한다',
      async (tradeStatus) => {
        stock.findFirst.mockResolvedValue(stockOf({ tradeStatus }));

        const error = await errorOf(
          service.createAlert(USER_ID, { stockId: 1, targetPrice: 7_000 }),
        );

        expect(error.error).toBe(PriceAlertErrors.STOCK_NOT_ALERTABLE);
        expect(priceAlert.create).not.toHaveBeenCalled();
      },
    );

    it('호가 단위에 맞지 않으면 거부한다', async () => {
      const error = await errorOf(
        service.createAlert(USER_ID, { stockId: 1, targetPrice: 7_005 }),
      );

      expect(error.error).toBe(PriceAlertErrors.INVALID_PRICE_TICK);
      expect(priceAlert.create).not.toHaveBeenCalled();
    });

    it('최소 주문 가격보다 낮으면 거부한다', async () => {
      const error = await errorOf(
        service.createAlert(USER_ID, { stockId: 1, targetPrice: 90 }),
      );

      expect(error.error).toBe(PriceAlertErrors.PRICE_TOO_LOW);
    });

    it('현재가와 같으면 거부한다', async () => {
      const error = await errorOf(
        service.createAlert(USER_ID, { stockId: 1, targetPrice: 6_750 }),
      );

      expect(error.error).toBe(PriceAlertErrors.SAME_AS_CURRENT_PRICE);
      expect(priceAlert.create).not.toHaveBeenCalled();
    });

    it('같은 상품에 같은 가격의 알림이 있으면 거부한다', async () => {
      priceAlert.create.mockRejectedValue(duplicateError());

      const error = await errorOf(
        service.createAlert(USER_ID, { stockId: 1, targetPrice: 7_000 }),
      );

      expect(error.error).toBe(PriceAlertErrors.DUPLICATE);
    });
  });

  describe('updateAlert', () => {
    beforeEach(() => {
      priceAlert.findFirst.mockResolvedValue({
        ...alertOf({
          isActive: false,
          version: 2n,
          triggeredDate: CREATE_DATE,
        }),
        stock: stockOf(),
      });
      priceAlert.update.mockImplementation(({ data }) =>
        Promise.resolve(
          alertOf({ targetPrice: data.targetPrice, version: 3n }),
        ),
      );
    });

    it('설정 가격을 바꾸고 버전을 올려 다시 켠다', async () => {
      const result = await service.updateAlert(USER_ID, 12, 7_500);

      expect(priceAlert.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: 12, userId: USER_ID } }),
      );
      expect(priceAlert.update).toHaveBeenCalledWith({
        where: { id: 12 },
        data: {
          targetPrice: 7_500n,
          isActive: true,
          requiresPriceReentry: false,
          triggeredDate: null,
          version: { increment: 1 },
        },
      });
      expect(result).toMatchObject({
        targetPrice: 7_500,
        isActive: true,
        triggeredDate: null,
      });
    });

    it('없거나 다른 회원의 알림이면 거부한다', async () => {
      priceAlert.findFirst.mockResolvedValue(null);

      const error = await errorOf(service.updateAlert(USER_ID, 12, 7_500));

      expect(error.error).toBe(PriceAlertErrors.NOT_FOUND);
      expect(priceAlert.update).not.toHaveBeenCalled();
    });

    it('INT 범위를 벗어난 ID는 DB를 조회하지 않고 없는 알림으로 처리한다', async () => {
      const error = await errorOf(
        service.updateAlert(USER_ID, 2_147_483_648, 7_500),
      );

      expect(error.error).toBe(PriceAlertErrors.NOT_FOUND);
      expect(priceAlert.findFirst).not.toHaveBeenCalled();
    });

    it('설정 가격 규칙은 등록과 같다', async () => {
      const error = await errorOf(service.updateAlert(USER_ID, 12, 6_750));

      expect(error.error).toBe(PriceAlertErrors.SAME_AS_CURRENT_PRICE);
      expect(priceAlert.update).not.toHaveBeenCalled();
    });

    it('이미 울린 같은 목표가는 현재가와 같아도 재도달 알림으로 다시 켠다', async () => {
      currentPrices({ 1: 7_000 });

      const result = await service.updateAlert(USER_ID, 12, 7_000);

      expect(priceAlert.update).toHaveBeenCalledWith({
        where: { id: 12, version: 2n, isActive: false },
        data: {
          targetPrice: 7_000n,
          isActive: true,
          requiresPriceReentry: true,
          triggeredDate: null,
          version: { increment: 1 },
        },
      });
      expect(result).toMatchObject({
        alertId: 12,
        targetPrice: 7_000,
        isActive: true,
        triggeredDate: null,
      });
    });

    it('이미 재도달을 기다리는 상태에서 같은 재설정 요청은 버전을 올리지 않는다', async () => {
      currentPrices({ 1: 7_000 });
      priceAlert.findFirst.mockResolvedValue({
        ...alertOf({ version: 3n, requiresPriceReentry: true }),
        stock: stockOf(),
      });

      await expect(
        service.updateAlert(USER_ID, 12, 7_000),
      ).resolves.toMatchObject({
        alertId: 12,
        targetPrice: 7_000,
        isActive: true,
      });
      expect(priceAlert.update).not.toHaveBeenCalled();
    });

    it('도달하지 않고 비활성화된 알림은 현재가와 같은 가격에 다시 켤 수 없다', async () => {
      currentPrices({ 1: 7_000 });
      priceAlert.findFirst.mockResolvedValue({
        ...alertOf({ isActive: false }),
        stock: stockOf(),
      });

      const error = await errorOf(service.updateAlert(USER_ID, 12, 7_000));

      expect(error.error).toBe(PriceAlertErrors.SAME_AS_CURRENT_PRICE);
      expect(priceAlert.update).not.toHaveBeenCalled();
    });

    it('재설정 요청 중 먼저 저장된 알림 상태를 덮어쓰지 않는다', async () => {
      currentPrices({ 1: 7_000 });
      priceAlert.update.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError('Record changed', {
          code: 'P2025',
          clientVersion: 'test',
        }),
      );

      const error = await errorOf(service.updateAlert(USER_ID, 12, 7_000));

      expect(priceAlert.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 12, version: 2n, isActive: false },
        }),
      );
      expect(error.error).toBe(PriceAlertErrors.UPDATE_CONFLICT);
    });

    it('같은 상품의 다른 알림과 가격이 겹치면 거부한다', async () => {
      priceAlert.update.mockRejectedValue(duplicateError());

      const error = await errorOf(service.updateAlert(USER_ID, 12, 7_500));

      expect(error.error).toBe(PriceAlertErrors.DUPLICATE);
    });
  });

  describe('deleteAlert', () => {
    it('내 알림만 삭제한다', async () => {
      priceAlert.deleteMany.mockResolvedValue({ count: 1 });

      await service.deleteAlert(USER_ID, 12);

      expect(priceAlert.deleteMany).toHaveBeenCalledWith({
        where: { id: 12, userId: USER_ID },
      });
    });

    it('없거나 다른 회원의 알림이면 거부한다', async () => {
      priceAlert.deleteMany.mockResolvedValue({ count: 0 });

      const error = await errorOf(service.deleteAlert(USER_ID, 12));

      expect(error.error).toBe(PriceAlertErrors.NOT_FOUND);
    });
  });

  describe('getAlerts', () => {
    const withStock = (id: number, stockId: number) => ({
      ...alertOf({ id, stockId }),
      stock: stockOf({ id: stockId, name: `상품${stockId}` }),
    });

    beforeEach(() => {
      currentPrices({ 1: 6_750, 2: 1_200 });
    });

    it('최근 등록순으로 상품별 현재가와 함께 돌려주고, 다음 페이지가 있으면 커서를 준다', async () => {
      priceAlert.findMany.mockResolvedValue([
        withStock(30, 1),
        withStock(20, 2),
        withStock(10, 1),
      ]);

      const result = await service.getAlerts(USER_ID, { size: 2 });

      expect(priceAlert.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { userId: USER_ID },
          orderBy: { id: 'desc' },
          take: 3,
        }),
      );
      // 페이지 안의 상품을 한 번씩만 넘긴다.
      expect(
        charts.getDailySummaries.mock.calls[0][0].map(
          ({ id }: { id: number }) => id,
        ),
      ).toEqual([1, 2]);
      expect(result.items).toEqual([
        expect.objectContaining({
          alertId: 30,
          stockName: '상품1',
          currentPrice: 6_750,
        }),
        expect.objectContaining({
          alertId: 20,
          stockName: '상품2',
          currentPrice: 1_200,
        }),
      ]);
      expect(result.nextCursor).not.toBeNull();
    });

    it('커서와 상품으로 거른다', async () => {
      priceAlert.findMany.mockResolvedValue([withStock(10, 1)]);
      const cursor = Buffer.from(JSON.stringify({ alertId: 20 })).toString(
        'base64url',
      );

      const result = await service.getAlerts(USER_ID, {
        stockId: 1,
        cursor,
        size: 2,
      });

      expect(priceAlert.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { userId: USER_ID, stockId: 1, id: { lt: 20 } },
        }),
      );
      expect(result.nextCursor).toBeNull();
    });

    it('알림이 없으면 빈 목록이다', async () => {
      priceAlert.findMany.mockResolvedValue([]);

      const result = await service.getAlerts(USER_ID, { size: 20 });

      expect(result).toEqual({ items: [], nextCursor: null });
    });

    it.each([
      ['base64가 아닌 값', '!!!'],
      [
        'alertId가 없는 값',
        Buffer.from(JSON.stringify({})).toString('base64url'),
      ],
      [
        'INT 범위를 벗어난 값',
        Buffer.from(JSON.stringify({ alertId: 2_147_483_648 })).toString(
          'base64url',
        ),
      ],
    ])('커서가 %s이면 거부한다', async (_, cursor) => {
      const error = await errorOf(
        service.getAlerts(USER_ID, { cursor, size: 20 }),
      );

      expect(error.error).toBe(PriceAlertErrors.INVALID_CURSOR);
      expect(priceAlert.findMany).not.toHaveBeenCalled();
    });
  });
});
