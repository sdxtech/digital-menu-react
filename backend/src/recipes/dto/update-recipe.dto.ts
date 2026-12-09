import {
  IsArray,
  IsDateString,
  IsBoolean,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsPositive,
  IsString,
  IsUrl,
  Min,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { RecipeIngredientDto } from './create-recipe.dto';

export class DraftRevisionDto {
  @IsOptional()
  @IsDateString()
  expectedUpdatedAt?: string;
}

export class UpdateRecipeDto extends DraftRevisionDto {
  @IsOptional()
  @IsString()
  site?: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  priceSourceSite?: string;

  @IsOptional()
  @IsNumber()
  @IsPositive()
  targetFoodCostPercentage?: number | null;

  @IsOptional()
  @IsBoolean()
  saveAsDraft?: boolean;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  name?: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  category?: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  cookingMethod?: string[];

  @IsOptional()
  @IsUrl({
    require_protocol: true,
    require_tld: false,
    protocols: ['http', 'https'],
  })
  imageUrl?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  price?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  portionSize?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  foodCostRecipe?: number;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => RecipeIngredientDto)
  ingredients?: RecipeIngredientDto[];
}
