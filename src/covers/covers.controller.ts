import {
  Body,
  Controller,
  Get,
  HttpStatus,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import { type Response } from 'express';
import { ZodResponse } from 'nestjs-zod';
import { AuthGuard } from '../auth/guard/auth.guard';
import { RolesGuard } from '../auth/guard/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { UserRole } from '../users/user-role.enum';
import { IdParamDto } from '../shared/dto/id-param.dto';
import { FileNameParamDto } from '../shared/dto/file-name-param.dto';
import { CoversService } from './covers.service';
import { CoverResponseDto } from './dto/cover-response.dto';
import { CoversListResponseDto } from './dto/covers-list-response.dto';
import { CreateCoverDto } from './dto/create-cover.dto';
import { FindAllCoversQueryDto } from './dto/find-all-covers-query.dto';
import { RecalculateCoverDto } from './dto/recalculate-cover.dto';
import { UpdateCoverDto } from './dto/update-cover.dto';

@Controller('covers')
export class CoversController {
  constructor(private readonly coversService: CoversService) {}

  /**
   * Creates a cover on first use (201) and returns the existing one on a
   * repeated POST for the same file (200) — idempotent by design.
   */
  @Post()
  @Roles(UserRole.Admin, UserRole.Moderator)
  @UseGuards(AuthGuard, RolesGuard)
  @ZodResponse({ type: CoverResponseDto })
  async create(
    @Body() createCoverDto: CreateCoverDto,
    @Res({ passthrough: true }) response: Response,
  ): Promise<CoverResponseDto> {
    const { cover, created } = await this.coversService.create(createCoverDto);
    response.status(created ? HttpStatus.CREATED : HttpStatus.OK);
    return cover;
  }

  @Get()
  @ZodResponse({ type: CoversListResponseDto })
  async findAll(
    @Query() query: FindAllCoversQueryDto,
  ): Promise<CoversListResponseDto> {
    return await this.coversService.findAll(query);
  }

  @Get('by-file/:fileName')
  @ZodResponse({ type: CoverResponseDto })
  async findByFileName(
    @Param() params: FileNameParamDto,
  ): Promise<CoverResponseDto> {
    const cover = await this.coversService.findByFileName(params.fileName);
    if (!cover) {
      throw new NotFoundException(
        `Cover for file "${params.fileName}" not found`,
      );
    }
    return cover;
  }

  @Get(':id')
  @ZodResponse({ type: CoverResponseDto })
  async findOne(@Param() params: IdParamDto): Promise<CoverResponseDto> {
    const cover = await this.coversService.findOne(params.id);
    if (!cover) {
      throw new NotFoundException(`Cover with id "${params.id}" not found`);
    }
    return cover;
  }

  @Patch(':id')
  @Roles(UserRole.Admin, UserRole.Moderator)
  @UseGuards(AuthGuard, RolesGuard)
  @ZodResponse({ type: CoverResponseDto })
  async update(
    @Param() params: IdParamDto,
    @Body() updateCoverDto: UpdateCoverDto,
  ): Promise<CoverResponseDto> {
    return await this.coversService.update(params.id, updateCoverDto);
  }

  @Post(':id/recalculate')
  @Roles(UserRole.Admin, UserRole.Moderator)
  @UseGuards(AuthGuard, RolesGuard)
  @ZodResponse({ type: CoverResponseDto })
  async recalculate(
    @Param() params: IdParamDto,
    @Body() recalculateCoverDto: RecalculateCoverDto,
  ): Promise<CoverResponseDto> {
    return await this.coversService.recalculate(
      params.id,
      recalculateCoverDto?.blurhashComponents,
    );
  }
}
