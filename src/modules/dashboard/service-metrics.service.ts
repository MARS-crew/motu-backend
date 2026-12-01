import { Injectable } from '@nestjs/common';
import { BusinessException } from '../../common/exceptions/business.exception.js';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import { ChartInterval, Role } from '../../generated/prisma/client.js';
import { candleStartOf } from '../charts/candle-time.js';
import {
  DAY_MS,
  KST_OFFSET_MS,
  SERVICE_METRICS_MAX_DAYS,
  ServiceMetricsUnit,
} from './dashboard.constants.js';
import { DashboardErrors } from './dashboard.errors.js';
import { DashboardService, Totals } from './dashboard.service.js';
import { GetServiceMetricsReqDto } from './dto/req/get-service-metrics-req.dto.js';
import {
  CountMetricResDto,
  GetServiceMetricsResDto,
  MetricsPeriodResDto,
  RateMetricResDto,
  ServiceMetricsBucketResDto,
} from './dto/res/get-service-metrics-res.dto.js';

/** 한국 날짜 구간. 시각은 한국 시간 00시이고 end는 포함하지 않는다. */
interface Range {
  start: number;
  end: number;
}

/** 기간 하나의 카드 값 */
interface PeriodCounts {
  userCount: number;
  activeUserCount: number;
  listedStockCount: number;
  listingApplicationCount: number;
}

/**
 * 서비스 주요 지표 (ADM-MON-03). 선택 기간과 바로 앞의 같은 길이 기간을 비교한다.
 * 회원·상품 수는 가입·탈퇴·거래 시작·삭제 시각으로 그 시점 값을 센다.
 */
@Injectable()
export class ServiceMetricsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly dashboard: DashboardService,
  ) {}

  async getServiceMetrics(
    query: GetServiceMetricsReqDto,
    now: Date = new Date(),
  ): Promise<GetServiceMetricsResDto> {
    const current = this.rangeOf(query, now);
    const days = (current.end - current.start) / DAY_MS;
    const previous = {
      start: current.start - days * DAY_MS,
      end: current.start,
    };

    const [counts, previousCounts, daily] = await Promise.all([
      this.countPeriod(current),
      this.countPeriod(previous),
      this.dashboard.dailyTotals(
        new Date(previous.start),
        new Date(current.end),
      ),
    ]);

    return {
      unit: query.unit,
      period: periodOf(current),
      previousPeriod: periodOf(previous),
      summary: {
        userCount: rate(counts.userCount, previousCounts.userCount),
        activeUserCount: rate(
          counts.activeUserCount,
          previousCounts.activeUserCount,
        ),
        listedStockCount: diff(
          counts.listedStockCount,
          previousCounts.listedStockCount,
        ),
        listingApplicationCount: diff(
          counts.listingApplicationCount,
          previousCounts.listingApplicationCount,
        ),
      },
      buckets: bucketsOf(current, query.unit, daily),
      previousBuckets: bucketsOf(previous, query.unit, daily),
    };
  }

  /** 요청 기간. 시작일이 종료일보다 늦거나, 종료일이 오늘 뒤거나, 365일을 넘으면 막는다. */
  private rangeOf(query: GetServiceMetricsReqDto, now: Date): Range {
    const start = kstDayStart(query.from);
    const end = kstDayStart(query.to) + DAY_MS;
    const tomorrow = candleStartOf(now, ChartInterval.DAY).getTime() + DAY_MS;
    if (
      start >= end ||
      end > tomorrow ||
      end - start > SERVICE_METRICS_MAX_DAYS * DAY_MS
    ) {
      throw new BusinessException(DashboardErrors.METRICS_INVALID_PERIOD);
    }
    return { start, end };
  }

  /**
   * 기간 하나의 카드 값.
   * - 전체 회원: 기간 끝 전에 가입했고 그때 탈퇴하지 않은 일반 회원
   * - 활성 회원: 기간 중 로그인·로그인 갱신(Refresh 토큰 발급)이 있는 일반 회원
   * - 상장 상품: 기간 끝 전에 거래를 시작했고 그때 삭제되지 않은 상품
   * - 상장 신청: 기간 중 최종 제출된 신청
   */
  private async countPeriod(range: Range): Promise<PeriodCounts> {
    const start = new Date(range.start);
    const end = new Date(range.end);
    const [userCount, activeUserCount, listedStockCount, applicationCount] =
      await Promise.all([
        this.prisma.user.count({
          where: {
            role: Role.USER,
            createDate: { lt: end },
            OR: [{ deletedDate: null }, { deletedDate: { gte: end } }],
          },
        }),
        this.prisma.user.count({
          where: {
            role: Role.USER,
            refreshTokens: { some: { createDate: { gte: start, lt: end } } },
          },
        }),
        this.prisma.stock.count({
          where: {
            listingDate: { lt: end },
            OR: [{ isDeleted: false }, { deletedDate: { gte: end } }],
          },
        }),
        this.prisma.listingApplication.count({
          where: { submittedAt: { gte: start, lt: end } },
        }),
      ]);
    return {
      userCount,
      activeUserCount,
      listedStockCount,
      listingApplicationCount: applicationCount,
    };
  }
}

/** YYYY-MM-DD 한국 날짜의 00시 */
function kstDayStart(date: string): number {
  return new Date(`${date}T00:00:00+09:00`).getTime();
}

/** 한국 시간 00시 시각의 날짜 (YYYY-MM-DD) */
function kstDate(time: number): string {
  return new Date(time + KST_OFFSET_MS).toISOString().slice(0, 10);
}

function periodOf(range: Range): MetricsPeriodResDto {
  return { from: kstDate(range.start), to: kstDate(range.end - DAY_MS) };
}

function rate(current: number, previous: number): RateMetricResDto {
  return {
    current,
    previous,
    changeRate:
      previous > 0
        ? Math.round(((current - previous) / previous) * 100 * 100) / 100
        : null,
  };
}

function diff(current: number, previous: number): CountMetricResDto {
  return { current, previous, change: current - previous };
}

/** day(한국 시간 00시)가 속한 단위 구간의 시작 */
function unitStartOf(day: number, unit: ServiceMetricsUnit): number {
  switch (unit) {
    case ServiceMetricsUnit.DAY:
      return day;
    case ServiceMetricsUnit.WEEK: {
      // 0 일요일 ~ 6 토요일 → 월요일까지 거슬러 간다.
      const weekday = new Date(day + KST_OFFSET_MS).getUTCDay();
      return day - ((weekday + 6) % 7) * DAY_MS;
    }
    case ServiceMetricsUnit.MONTH:
      return candleStartOf(new Date(day), ChartInterval.MONTH).getTime();
  }
}

/** 기간을 단위 구간으로 나눠 일별 합계를 더한다. 첫·마지막 구간은 기간 안쪽으로 자른다. */
function bucketsOf(
  range: Range,
  unit: ServiceMetricsUnit,
  daily: Map<number, Totals>,
): ServiceMetricsBucketResDto[] {
  const groups: { key: number; from: number; to: number; totals: Totals }[] =
    [];
  for (let day = range.start; day < range.end; day += DAY_MS) {
    const key = unitStartOf(day, unit);
    let group = groups.at(-1);
    if (group?.key !== key) {
      group = {
        key,
        from: day,
        to: day,
        totals: { volume: 0n, tradeAmount: 0n },
      };
      groups.push(group);
    }
    const totals = daily.get(day);
    group.to = day;
    group.totals = {
      volume: group.totals.volume + (totals?.volume ?? 0n),
      tradeAmount: group.totals.tradeAmount + (totals?.tradeAmount ?? 0n),
    };
  }
  return groups.map(({ from, to, totals }) => ({
    from: kstDate(from),
    to: kstDate(to),
    volume: Number(totals.volume),
    tradeAmount: Number(totals.tradeAmount),
  }));
}
