import { Injectable } from '@nestjs/common';

import {
  REPORT_DEFAULT_CURRENCY,
  REPORT_DEFAULT_LIMIT,
  REPORT_DEFAULT_PAGE,
  REPORT_DEFAULT_TYPE,
} from './report.constants';

import { FinancialReportDto } from './dto/financial-report.dto';
import { ReportQueryDto } from './dto/report-query.dto';
import { ReportRepository } from './repositories/report.repository';
import type { FinancialReport, ReportQueryOptions } from './types/report.types';
import { buildFinancialReportCsv } from './report.export';

@Injectable()
export class ReportService {
  constructor(private readonly reportRepository: ReportRepository) {}

  async getFinancialReport(
    userId: string,
    options: ReportQueryOptions = {},
  ): Promise<FinancialReport> {
    const includeDailyTrend = hasShortDateRange(options);
    const [
      reportData,
      categoryAccountFlows,
      transactions,
      dailyFinancialTrend,
    ] = await Promise.all([
      this.reportRepository.getFinancialReportData(userId, options),
      this.reportRepository.getCategoryAccountFlows(userId, options),
      this.reportRepository.getPaginatedTransactions(userId, options),
      includeDailyTrend
        ? this.reportRepository.getDailyFinancialTrend(userId, options)
        : Promise.resolve(undefined),
    ]);

    return {
      reportType: REPORT_DEFAULT_TYPE,
      currency: REPORT_DEFAULT_CURRENCY,
      totalCurrentBalance: reportData.totalCurrentBalance,
      startDate: reportData.monthlyFinancialSummary.startDate,
      endDate: reportData.monthlyFinancialSummary.endDate,
      generatedAt: new Date(),

      summary: reportData.summary,
      income: reportData.income,
      expense: reportData.expense,
      categoryAnalytics: reportData.categoryAnalytics,
      accountAnalytics: reportData.accountAnalytics,
      budgetPerformance: reportData.budgetPerformance,
      recurringPerformance: reportData.recurringPerformance,
      monthlyFinancialSummary: reportData.monthlyFinancialSummary,
      ...(dailyFinancialTrend ? { dailyFinancialTrend } : {}),
      cashFlow: reportData.cashFlow,
      categoryAccountFlows,
      transactions,
    };
  }

  async getFinancialReportDto(
    userId: string,
    options: ReportQueryOptions = {},
  ): Promise<FinancialReportDto> {
    const report = await this.getFinancialReport(userId, options);

    return new FinancialReportDto(report);
  }

  async exportFinancialReportCsv(
    userId: string,
    options: ReportQueryOptions = {},
  ): Promise<string> {
    const transactions = await this.reportRepository.getExportTransactions(
      userId,
      options,
    );

    return buildFinancialReportCsv(transactions);
  }

  buildQueryOptions(query: ReportQueryDto): ReportQueryOptions {
    return {
      startDate: query.startDate ? new Date(query.startDate) : undefined,
      endDate: query.endDate ? new Date(query.endDate) : undefined,
      type: query.type,
      accountId: query.accountId,
      categoryId: query.categoryId,
      page: query.page ?? REPORT_DEFAULT_PAGE,
      limit: query.limit ?? REPORT_DEFAULT_LIMIT,
    };
  }
}

function hasShortDateRange(options: ReportQueryOptions): boolean {
  if (!options.startDate || !options.endDate) {
    return false;
  }

  const duration = options.endDate.getTime() - options.startDate.getTime();
  const dayCount = Math.max(1, Math.ceil(duration / 86_400_000));

  return duration >= 0 && dayCount <= 60;
}
