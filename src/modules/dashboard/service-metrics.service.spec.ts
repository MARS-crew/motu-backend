import { PrismaService } from '../../common/prisma/prisma.service.js';
import { Role } from '../../generated/prisma/client.js';
import { ServiceMetricsUnit } from './dashboard.constants.js';
import type { DashboardService, Totals } from './dashboard.service.js';
import { GetServiceMetricsReqDto } from './dto/req/get-service-metrics-req.dto.js';
import { ServiceMetricsService } from './service-metrics.service.js';

describe('ServiceMetricsService', () => {
  const user = { count: vi.fn() };
  const stock = { count: vi.fn() };
  const listingApplication = { count: vi.fn() };
  const prisma = {
    user,
    stock,
    listingApplication,
  } as unknown as PrismaService;
  const dashboard = { dailyTotals: vi.fn() };
  const service = new ServiceMetricsService(
    prisma,
    dashboard as unknown as DashboardService,
  );

  /** 한국 날짜 00시 */
  const day = (date: string) => new Date(`${date}T00:00:00+09:00`);
  const NOW = new Date('2026-11-30T10:00:00+09:00');
  const queryOf = (overrides: Partial<GetServiceMetricsReqDto>) =>
    Object.assign(new GetServiceMetricsReqDto(), overrides);
  const totalsOf = (entries: [string, number, number][]) =>
    new Map<number, Totals>(
      entries.map(([date, volume, tradeAmount]) => [
        day(date).getTime(),
        { volume: BigInt(volume), tradeAmount: BigInt(tradeAmount) },
      ]),
    );

  /** 기간 끝(lt)으로 현재·직전 기간을 나눠 값을 돌려준다. */
  const byPeriodEnd =
    (end: Date, current: number, previous: number) =>
    (args: { where: Record<string, unknown> }) => {
      const json = JSON.stringify(args.where);
      return Promise.resolve(
        json.includes(end.toISOString()) ? current : previous,
      );
    };

  beforeEach(() => {
    vi.resetAllMocks();
    dashboard.dailyTotals.mockResolvedValue(new Map());
    user.count.mockResolvedValue(0);
    stock.count.mockResolvedValue(0);
    listingApplication.count.mockResolvedValue(0);
  });

  it('같은 길이의 직전 기간과 비교해 카드 값을 준다', async () => {
    const end = day('2026-09-09');
    user.count.mockImplementation(
      (args: { where: { refreshTokens?: unknown } }) =>
        args.where.refreshTokens
          ? byPeriodEnd(end, 8_304, 8_165)(args)
          : byPeriodEnd(end, 12_480, 12_223)(args),
    );
    stock.count.mockImplementation(byPeriodEnd(end, 36, 33));
    listingApplication.count.mockImplementation(byPeriodEnd(end, 18, 20));

    const result = await service.getServiceMetrics(
      queryOf({ from: '2026-09-01', to: '2026-09-08' }),
      NOW,
    );

    expect(result.period).toEqual({ from: '2026-09-01', to: '2026-09-08' });
    expect(result.previousPeriod).toEqual({
      from: '2026-08-24',
      to: '2026-08-31',
    });
    expect(result.summary).toEqual({
      userCount: { current: 12_480, previous: 12_223, changeRate: 2.1 },
      activeUserCount: { current: 8_304, previous: 8_165, changeRate: 1.7 },
      listedStockCount: { current: 36, previous: 33, change: 3 },
      listingApplicationCount: { current: 18, previous: 20, change: -2 },
    });
    expect(user.count).toHaveBeenCalledWith({
      where: {
        role: Role.USER,
        createDate: { lt: end },
        OR: [{ deletedDate: null }, { deletedDate: { gte: end } }],
      },
    });
    expect(user.count).toHaveBeenCalledWith({
      where: {
        role: Role.USER,
        refreshTokens: {
          some: { createDate: { gte: day('2026-09-01'), lt: end } },
        },
      },
    });
    expect(stock.count).toHaveBeenCalledWith({
      where: {
        listingDate: { lt: end },
        OR: [{ isDeleted: false }, { deletedDate: { gte: end } }],
      },
    });
    expect(listingApplication.count).toHaveBeenCalledWith({
      where: { submittedAt: { gte: day('2026-09-01'), lt: end } },
    });
    expect(dashboard.dailyTotals).toHaveBeenCalledWith(day('2026-08-24'), end);
  });

  it('직전 기간 회원이 0명이면 증감률은 null', async () => {
    user.count.mockImplementation(byPeriodEnd(day('2026-09-02'), 5, 0));

    const { summary } = await service.getServiceMetrics(
      queryOf({ from: '2026-09-01', to: '2026-09-01' }),
      NOW,
    );

    expect(summary.userCount).toEqual({
      current: 5,
      previous: 0,
      changeRate: null,
    });
  });

  it('일별은 날마다 구간을 만들고 거래가 없는 날은 0이다', async () => {
    dashboard.dailyTotals.mockResolvedValue(
      totalsOf([
        ['2026-09-01', 100, 500_000],
        ['2026-09-02', 40, 200_000],
        ['2026-08-30', 7, 35_000],
      ]),
    );

    const result = await service.getServiceMetrics(
      queryOf({ from: '2026-09-01', to: '2026-09-03' }),
      NOW,
    );

    expect(result.unit).toBe(ServiceMetricsUnit.DAY);
    expect(result.buckets).toEqual([
      {
        from: '2026-09-01',
        to: '2026-09-01',
        volume: 100,
        tradeAmount: 500_000,
      },
      {
        from: '2026-09-02',
        to: '2026-09-02',
        volume: 40,
        tradeAmount: 200_000,
      },
      { from: '2026-09-03', to: '2026-09-03', volume: 0, tradeAmount: 0 },
    ]);
    expect(result.previousBuckets).toEqual([
      { from: '2026-08-29', to: '2026-08-29', volume: 0, tradeAmount: 0 },
      { from: '2026-08-30', to: '2026-08-30', volume: 7, tradeAmount: 35_000 },
      { from: '2026-08-31', to: '2026-08-31', volume: 0, tradeAmount: 0 },
    ]);
  });

  it('주별은 월요일에 나누고 첫·마지막 주는 기간 안쪽으로 자른다', async () => {
    dashboard.dailyTotals.mockResolvedValue(
      totalsOf([
        ['2026-09-01', 1, 10],
        ['2026-09-06', 2, 20],
        ['2026-09-07', 4, 40],
        ['2026-09-14', 8, 80],
      ]),
    );

    // 9/1(화) ~ 9/14(월), 직전 기간 8/18(화) ~ 8/31(월)
    const result = await service.getServiceMetrics(
      queryOf({
        from: '2026-09-01',
        to: '2026-09-14',
        unit: ServiceMetricsUnit.WEEK,
      }),
      NOW,
    );

    expect(result.buckets).toEqual([
      { from: '2026-09-01', to: '2026-09-06', volume: 3, tradeAmount: 30 },
      { from: '2026-09-07', to: '2026-09-13', volume: 4, tradeAmount: 40 },
      { from: '2026-09-14', to: '2026-09-14', volume: 8, tradeAmount: 80 },
    ]);
    expect(result.previousBuckets.map(({ from, to }) => [from, to])).toEqual([
      ['2026-08-18', '2026-08-23'],
      ['2026-08-24', '2026-08-30'],
      ['2026-08-31', '2026-08-31'],
    ]);
  });

  it('월별은 달마다 나누고 첫·마지막 달은 기간 안쪽으로 자른다', async () => {
    dashboard.dailyTotals.mockResolvedValue(
      totalsOf([
        ['2026-08-31', 1, 10],
        ['2026-09-01', 2, 20],
        ['2026-09-30', 4, 40],
        ['2026-10-10', 8, 80],
      ]),
    );

    // 8/15 ~ 10/10 (57일), 직전 기간 6/19 ~ 8/14
    const result = await service.getServiceMetrics(
      queryOf({
        from: '2026-08-15',
        to: '2026-10-10',
        unit: ServiceMetricsUnit.MONTH,
      }),
      NOW,
    );

    expect(result.buckets).toEqual([
      { from: '2026-08-15', to: '2026-08-31', volume: 1, tradeAmount: 10 },
      { from: '2026-09-01', to: '2026-09-30', volume: 6, tradeAmount: 60 },
      { from: '2026-10-01', to: '2026-10-10', volume: 8, tradeAmount: 80 },
    ]);
    expect(result.previousPeriod).toEqual({
      from: '2026-06-19',
      to: '2026-08-14',
    });
    expect(result.previousBuckets.map(({ from, to }) => [from, to])).toEqual([
      ['2026-06-19', '2026-06-30'],
      ['2026-07-01', '2026-07-31'],
      ['2026-08-01', '2026-08-14'],
    ]);
  });

  it('오늘까지, 최대 365일까지 조회할 수 있다', async () => {
    const result = await service.getServiceMetrics(
      queryOf({ from: '2025-12-01', to: '2026-11-30' }),
      NOW,
    );

    expect(result.buckets).toHaveLength(365);
  });

  it.each([
    ['시작일이 종료일보다 늦음', '2026-09-08', '2026-09-01'],
    ['종료일이 오늘 뒤', '2026-11-30', '2026-12-01'],
    ['366일', '2025-11-30', '2026-11-30'],
  ])('%s이면 DASHBOARD_METRICS_INVALID_PERIOD', async (_, from, to) => {
    await expect(
      service.getServiceMetrics(queryOf({ from, to }), NOW),
    ).rejects.toMatchObject({
      response: { code: 'DASHBOARD_METRICS_INVALID_PERIOD' },
    });
    expect(user.count).not.toHaveBeenCalled();
  });
});
